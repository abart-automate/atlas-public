/**
 * The Phase 2 device check (E3): runs the persistence layer on the phone's real IndexedDB, in a
 * database of its own so the app's data is never touched. Part one creates, edits, undoes,
 * deletes and checks records; the tester then closes and relaunches the app (offline); part two
 * checks that everything survived the restart, history included. Each step becomes a result row.
 *
 * @packageDocumentation
 */
import { uuidv7 } from 'uuidv7';
import { CLASSES, MIGRATIONS } from '../../domain/index.ts';
import { AtlasDatabase } from '../../persistence/database.ts';
import { RecordRepository } from '../../persistence/record-repository.ts';
import type { ResultRow } from './results-panel.tsx';
import { errorText } from './spike-utils.ts';

/** The check's own database: separate from the app's, and deleted by {@link clearCheck}. */
export const CHECK_DATABASE = 'controls-atlas-device-check';

/** The project the check's records belong to. */
const PROJECT = 'device-check';

/** What part one leaves behind, for part two to find after the restart. */
export interface CheckState {
  readonly deviceId: string;
  readonly areaId: string;
  readonly deviceRecordId: string;
  readonly controllerId: string;
  readonly cardIds: readonly string[];
  /** Live records part one leaves, and every record including tombstones. */
  readonly live: number;
  readonly total: number;
}

/** One step's outcome. */
interface Step {
  readonly step: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** Runs `steps` in order, timing each; a step that throws fails with the error. */
async function run(
  part: string,
  steps: readonly (readonly [string, () => Promise<string | Step>])[],
): Promise<ResultRow[]> {
  const rows: ResultRow[] = [];
  for (const [name, action] of steps) {
    const started = performance.now();
    let outcome: Step;
    try {
      const result = await action();
      outcome = typeof result === 'string' ? { step: name, ok: true, detail: result } : result;
    } catch (error) {
      outcome = { step: name, ok: false, detail: errorText(error) };
    }
    rows.push({ part, ...outcome, ms: Math.round(performance.now() - started) });
  }
  return rows;
}

/** A failed step when `condition` does not hold. */
function check(step: string, condition: boolean, detail: string): Step {
  return { step, ok: condition, detail };
}

function repositoryOn(db: AtlasDatabase, deviceId: string): RecordRepository {
  return new RecordRepository({
    db,
    session: {
      deviceId,
      userName: 'Device check',
      now: () => new Date().toISOString(),
      newId: uuidv7,
    },
    classes: CLASSES,
    migrations: MIGRATIONS,
  });
}

/** Saves a new record from its defaults plus `data`; returns its ID. */
async function saved(
  repository: RecordRepository,
  classId: string,
  data: Readonly<Record<string, unknown>>,
): Promise<string> {
  const draft = repository.newDraft(PROJECT, classId);
  const result = await repository.save({ ...draft, data: { ...draft.data, ...data } });
  if (!result.ok) throw new Error(`${classId} not saved: ${JSON.stringify(result.errors)}`);
  return draft.id;
}

/**
 * Part one, from an empty check database: create, edit, undo and redo, the delete rules, network
 * warnings and the derived-store check. Returns the rows and, when every step passed, the state
 * part two checks.
 */
export async function runPartOne(): Promise<{ rows: ResultRow[]; state?: CheckState }> {
  await clearCheck();
  const db = openCheck();
  const deviceId = uuidv7();
  const repository = repositoryOn(db, deviceId);
  const ids: Record<string, string> = {};
  const cardIds: string[] = [];

  const rows = await run('1', [
    [
      'create 8 records',
      async () => {
        ids['area'] = await saved(repository, 'area', { name: 'Check area' });
        ids['spare'] = await saved(repository, 'area', { name: 'Spare area' });
        ids['panel'] = await saved(repository, 'panel', {
          name: 'Check panel',
          area: [ids['area']],
        });
        ids['network'] = await saved(repository, 'network', {
          name: 'Check LAN',
          protocol: 'ethernet',
          protocolConfig: {
            ethernet: { vlanId: { value: 1 }, subnetMask: '255.255.255.0', gateway: '10.1.1.1' },
          },
        });
        const port = {
          id: 'e1',
          number: '1',
          networkId: ids['network'],
          params: { ipAddress: '10.1.1.20' },
        };
        ids['device'] = await saved(repository, 'device', {
          name: 'Check drive',
          area: [ids['area']],
          panel: [ids['panel']],
          ports: [port],
        });
        cardIds.push(
          await saved(repository, 'card', { name: 'Slot 1', type: 'io', ioType: 'digital' }),
        );
        cardIds.push(
          await saved(repository, 'card', { name: 'Slot 2', type: 'io', ioType: 'analog' }),
        );
        ids['controller'] = await saved(repository, 'controller', {
          name: 'Check rack',
          area: [ids['area']],
          cards: cardIds,
        });
        return `${String(await db.records.count())} records`;
      },
    ],
    [
      'edit, undo, redo',
      async () => {
        const device = required(ids, 'device');
        await repository.edit(device, 'name', 'Renamed drive');
        await repository.undo(PROJECT);
        const undone = (await repository.get(device))?.data['name'];
        await repository.redo(PROJECT);
        const redone = (await repository.get(device))?.data['name'];
        return check(
          'edit, undo, redo',
          undone === 'Check drive' && redone === 'Renamed drive',
          `undo → ${String(undone)}, redo → ${String(redone)}`,
        );
      },
    ],
    [
      'duplicate IP warning',
      async () => {
        const second = await repository.save({
          ...repository.newDraft(PROJECT, 'device'),
          data: {
            name: 'Clash',
            ports: [
              {
                id: 'e1',
                number: '1',
                networkId: required(ids, 'network'),
                params: { ipAddress: '10.1.1.20' },
              },
            ],
          },
        });
        const warned = second.warnings.some((w) => w.message.startsWith('Another port'));
        if (second.ok) ids['clash'] = second.record.id;
        return check(
          'duplicate IP warning',
          second.ok && warned,
          `${String(second.warnings.length)} warning(s)`,
        );
      },
    ],
    [
      'delete blocked, reassigned, deleted',
      async () => {
        const area = required(ids, 'area');
        const blocked = await repository.delete(area);
        const moved = await repository.reassign(area, required(ids, 'spare'));
        const done = await repository.delete(area);
        return check(
          'delete blocked, reassigned, deleted',
          !blocked.ok && moved.ok && done.ok,
          `blockers ${blocked.ok ? '0' : String(blocked.preview.blockers.length)}`,
        );
      },
    ],
    [
      'delete with children, then undo it',
      async () => {
        const controller = required(ids, 'controller');
        const result = await repository.delete(controller, { withChildren: true });
        const restored = await repository.undo(PROJECT);
        const live = (await repository.get(controller))?.deleted === false;
        return check(
          'delete with children, then undo it',
          result.ok && result.deleted.length === 3 && restored.length === 3 && live,
          `deleted ${result.ok ? String(result.deleted.length) : '0'}, restored ${String(restored.length)}`,
        );
      },
    ],
    [
      'derived stores agree with a rebuild',
      async () => {
        const differences = await repository.checkDerived(PROJECT);
        return check(
          'derived stores agree with a rebuild',
          differences.length === 0,
          `${String(differences.length)} differences`,
        );
      },
    ],
  ]);
  const total = await db.records.count();
  const live = (await db.records.toArray()).filter((r) => !r.deleted).length;
  db.close();
  if (!rows.every((row) => row['ok'] === true)) return { rows };
  const state: CheckState = {
    deviceId,
    areaId: required(ids, 'area'),
    deviceRecordId: required(ids, 'device'),
    controllerId: required(ids, 'controller'),
    cardIds,
    live,
    total,
  };
  return { rows, state };
}

/**
 * Part two, after the app was closed and relaunched: the records, tombstones, history and derived
 * stores part one left are all there and still agree.
 */
export async function runPartTwo(state: CheckState): Promise<ResultRow[]> {
  const db = openCheck();
  const repository = repositoryOn(db, state.deviceId);
  const rows = await run('2', [
    [
      'records survived',
      async () => {
        const all = await db.records.toArray();
        const live = all.filter((r) => !r.deleted).length;
        return check(
          'records survived',
          all.length === state.total && live === state.live,
          `${String(live)} live of ${String(all.length)}`,
        );
      },
    ],
    [
      'edits and tombstones survived',
      async () => {
        const device = await repository.get(state.deviceRecordId);
        const area = await repository.get(state.areaId);
        const cards = await Promise.all(state.cardIds.map((id) => repository.get(id)));
        return check(
          'edits and tombstones survived',
          device?.data['name'] === 'Renamed drive' &&
            area?.deleted === true &&
            cards.every((card) => card?.deleted === false),
          `device "${String(device?.data['name'])}", area deleted ${String(area?.deleted)}`,
        );
      },
    ],
    [
      'history survived: undo after restart',
      async () => {
        const undone = await repository.undo(PROJECT);
        const back = await repository.redo(PROJECT);
        return check(
          'history survived: undo after restart',
          undone.length > 0 && back.length > 0,
          `undid ${String(undone.length)} record(s)`,
        );
      },
    ],
    [
      'derived stores agree with a rebuild',
      async () => {
        const differences = await repository.checkDerived(PROJECT);
        return check(
          'derived stores agree with a rebuild',
          differences.length === 0,
          `${String(differences.length)} differences`,
        );
      },
    ],
    [
      'storage is persistent',
      async () => {
        // StorageManager.persisted is in Safari 15.2+ and Chrome: every target browser.
        const persisted = await navigator.storage.persisted();
        // Informational: the app asks for persistence at first run (Phase 0), not this page.
        return {
          step: 'storage is persistent',
          ok: true,
          detail: `persisted ${String(persisted)}, online ${String(navigator.onLine)}`,
        };
      },
    ],
  ]);
  db.close();
  return rows;
}

/** Deletes the check database. */
export async function clearCheck(): Promise<void> {
  await openCheck().delete();
}

function openCheck(): AtlasDatabase {
  return new AtlasDatabase(CHECK_DATABASE);
}

function required(ids: Readonly<Record<string, string>>, key: string): string {
  const id = ids[key];
  if (id === undefined) throw new Error(`No ${key} record from an earlier step`);
  return id;
}
