/**
 * The schema-driven regression test (domain half): adding a field to a class definition, of any
 * type, makes it validate, export (the XLSX report included) and count toward completion, with no change anywhere else.
 * The persistence half is `src/persistence/schema-driven.test.ts`; the UI half, which renders,
 * validates and saves a new class through the real form, is `src/ui/schema-driven.test.tsx`.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addition, withField } from './__fixtures__/field-additions.ts';
import { recordCompletion } from './completion/completion.ts';
import { exportField } from './fields/field-type-registry.ts';
import { reportSheets } from './report/report-sheets.ts';
import { effectiveDefinition } from './schema/requirement-overrides.ts';
import { validateRecord } from './validation/validate-record.ts';

describe('adding a field to a class definition', () => {
  it('makes it validate, export and count toward completion with no other change', () => {
    fc.assert(
      fc.property(addition, ({ definition, field, value }) => {
        const built = withField(definition, field);
        // An optional field counts once the user marks it required (Settings overrides).
        const counted = field.required
          ? built
          : effectiveDefinition(built, { [`${built.id}.${field.id}`]: { required: true } })
              .definition;
        const record = (data: Record<string, unknown>) => ({ id: 'r', data });

        // Validates: a good value passes, a bad one is reported at the field's path.
        expect(validateRecord(built, record({ [field.id]: value })).errors).toEqual([]);
        const bad = validateRecord(built, record({ [field.id]: Symbol('bad') })).errors;
        expect(bad.map((issue) => issue.path)).toEqual([field.id]);

        // Exports: its own columns, named from its path, holding the value.
        const cells = exportField(field.id, field, value);
        expect(Object.keys(cells).every((column) => column.startsWith(field.id))).toBe(true);
        expect(Object.values(cells).some((cell) => cell !== null)).toBe(true);
        expect(Object.keys(exportField(field.id, field, undefined))).toEqual(Object.keys(cells));

        // Reports: the same columns on the class's sheet of the XLSX report.
        const stored = {
          ...record({ [field.id]: value }),
          projectId: 'p',
          classId: built.id,
          schemaVersion: built.version,
          userData: {},
          createdAt: '',
          createdBy: '',
          updatedAt: '',
          updatedBy: '',
          deviceId: '',
          stamps: {},
          deleted: false,
        };
        const [sheet] = reportSheets([built], [stored]);
        for (const [column, cell] of Object.entries(cells)) {
          expect(sheet?.rows[0]?.[sheet.columns.indexOf(column)]).toEqual(cell);
        }

        // Counts: one more required item, done once the value is entered.
        const before = recordCompletion(definition, {});
        expect(recordCompletion(counted, {})).toMatchObject({
          done: before.done,
          total: before.total + 1,
        });
        expect(recordCompletion(counted, { [field.id]: value })).toMatchObject({
          done: before.done + 1,
          total: before.total + 1,
        });
      }),
      { numRuns: 300 },
    );
  });
});
