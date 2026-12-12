/**
 * The schema-driven regression test (persistence half): a field added to a class definition, of
 * any type, saves, reloads, shows in summaries when chosen as a list column, and counts in
 * roll-ups, with no change to persistence.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addition, withField } from '../domain/__fixtures__/field-additions.ts';
import { CLASSES, createClassRegistry, MIGRATIONS, type ClassRegistry } from '../domain/index.ts';
import { testDatabase, testSession } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { RecordRepository } from './record-repository.ts';

function repositoryOn(db: AtlasDatabase, classes: ClassRegistry): RecordRepository {
  return new RecordRepository({ db, session: testSession(), classes, migrations: MIGRATIONS });
}

/** Saves a new `classId` record in `projectId` from its defaults plus `data`; returns its ID. */
async function saved(
  repository: RecordRepository,
  projectId: string,
  classId: string,
  data: Readonly<Record<string, unknown>>,
): Promise<string> {
  const draft = repository.newDraft(projectId, classId);
  const result = await repository.save({ ...draft, data: { ...draft.data, ...data } });
  if (!result.ok) throw new Error(`Not saved: ${JSON.stringify(result.errors)}`);
  return draft.id;
}

describe('adding a field to a class definition', () => {
  it('makes it save, reload, show as a list column and count in roll-ups', async () => {
    await fc.assert(
      fc.asyncProperty(addition, async ({ definition, field, value }) => {
        const built = withField(definition, field);
        const classes = createClassRegistry(
          CLASSES.all.map((shipped) => (shipped.id === built.id ? built : shipped)),
        );
        const db = testDatabase();
        const repository = repositoryOn(db, classes);

        // Saves and reloads, through a new repository on the same database.
        const id = await saved(repository, 'with', built.id, { [field.id]: value });
        const reloaded = await repositoryOn(db, classes).get(id);
        expect(reloaded?.data[field.id]).toEqual(value);

        // Shows in summaries once chosen as a list column.
        await repository.settings.setListColumns(built.id, [field.id]);
        expect((await db.summaries.get(id))?.columns).toEqual({ [field.id]: value });

        // Counts in roll-ups: one more required item, done only where the value was entered.
        // An optional field counts once the user marks it required.
        if (!field.required) {
          await repository.settings.setOverride(built.id, field.id, { required: true });
        }
        await saved(repository, 'without', built.id, {});
        const baseline = repositoryOn(testDatabase(), CLASSES);
        await saved(baseline, 'without', built.id, {});
        const before = (await baseline.rollup('without')).completion;
        const empty = await repository.rollup('without');
        const filled = await repository.rollup('with');
        expect(empty.counts).toEqual({ [built.id]: 1 });
        expect(filled.counts).toEqual({ [built.id]: 1 });
        expect(empty.completion).toEqual({ done: before.done, total: before.total + 1 });
        expect(filled.completion).toEqual({ done: before.done + 1, total: before.total + 1 });

        expect(await repository.checkDerived('with')).toEqual([]);
        db.close();
      }),
      { numRuns: 60 },
    );
  });
});
