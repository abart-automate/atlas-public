/**
 * Which records an export of one Area holds (DECISIONS › Export by Area): the Area, its sub-Areas
 * at any depth, every record placed in them, and every record those link to, followed link by
 * link, so an import has no broken links. Tombstoned records count like live ones, since only
 * tombstones carry deletes between phones. Pure: works on records and their definitions only.
 *
 * @packageDocumentation
 */
import { nestingField, recordKeys } from '../groups/record-keys.ts';
import type { RecordEnvelope } from '../record-envelope.ts';
import type { ClassDefinition } from '../schema/define-class.ts';
import { recordValues } from '../schema/user-attributes.ts';
import { recordLinks } from './record-links.ts';

/** The fields of a record that scope reads. */
export type ScopeRecord = Pick<RecordEnvelope, 'id' | 'classId' | 'data' | 'userData'>;

/**
 * The IDs of the records in an export of Area `areaId` from `records` (one project's, with its
 * project record `projectId`). Records of a class `definitionOf` does not know are placed by
 * their keys but link to nothing. A link to a record not in `records` is ignored.
 */
export function areaScope(
  areaId: string,
  projectId: string,
  records: readonly ScopeRecord[],
  definitionOf: (classId: string) => ClassDefinition | undefined,
): Set<string> {
  const byId = new Map(records.map((record) => [record.id, record]));
  const values = new Map(records.map((record) => [record.id, recordValues(record)]));
  const valuesOf = (id: string) => values.get(id) ?? {};

  // The Area and every record nesting under it (sub-Areas), at any depth.
  const areas = new Set([areaId]);
  const nests = records.flatMap((record) => {
    const definition = definitionOf(record.classId);
    const field = definition === undefined ? undefined : nestingField(definition);
    const parent: unknown = field === undefined ? undefined : valuesOf(record.id)[field];
    const parentId: unknown = Array.isArray(parent) ? parent[0] : undefined;
    return typeof parentId === 'string' ? [[record.id, parentId] as const] : [];
  });
  growUntilStable(areas, () => nests.filter(([, parent]) => areas.has(parent)).map(([id]) => id));

  // Records placed in those Areas, or in a Panel placed there.
  const scope = new Set(areas);
  growUntilStable(scope, () =>
    records
      .filter((record) => {
        const keys = recordKeys(valuesOf(record.id));
        return (
          (keys.areaId !== undefined && areas.has(keys.areaId)) ||
          (keys.panelId !== undefined && scope.has(keys.panelId))
        );
      })
      .map((record) => record.id),
  );
  scope.add(projectId);

  // Everything they link to (children, references, ports' Networks, switch ports), onward.
  const linksOf = (id: string): string[] => {
    const record = byId.get(id);
    const definition = record === undefined ? undefined : definitionOf(record.classId);
    if (definition === undefined) return [];
    return recordLinks(definition, valuesOf(id)).map((link) => link.toRecordId);
  };
  let frontier = [...scope];
  while (frontier.length > 0) {
    frontier = frontier.flatMap(linksOf).filter((id) => byId.has(id) && !scope.has(id));
    for (const id of frontier) scope.add(id);
  }
  return new Set([...scope].filter((id) => byId.has(id)));
}

/** Adds what `next` returns to `set` until it adds nothing new. */
function growUntilStable(set: Set<string>, next: () => readonly string[]): void {
  for (;;) {
    const before = set.size;
    for (const id of next()) set.add(id);
    if (set.size === before) return;
  }
}
