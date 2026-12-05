import { describe, expect, it } from 'vitest';
import type {
  BooleanField,
  EnumField,
  FieldCondition,
  FieldDefinition,
  TextField,
} from '../fields/field-definition.ts';
import { applicableFields, conditionMet, conditionProblems, valueAtPath } from './conditions.ts';
import { ClassDefinitionError, defineClass, nest } from './define-class.ts';
import { walkFields } from './field-tree.ts';

const base = { label: 'F', required: true, hidden: false } as const;
const cardType: EnumField = {
  ...base,
  id: 'type',
  type: 'enum',
  options: ['controller', 'network', 'io'].map((value) => ({ value, label: value })),
};
const redundant: BooleanField = { ...base, id: 'redundant', type: 'boolean' };
const text = (id: string, when?: FieldCondition): TextField =>
  when === undefined ? { ...base, id, type: 'text' } : { ...base, id, type: 'text', when };

const card = defineClass({
  id: 'card',
  label: 'Card',
  version: 1,
  parts: [
    cardType,
    redundant,
    text('name'),
    text('ports', { path: 'type', values: ['controller', 'network'] }),
    text('ioType', { path: 'type', values: ['io'] }),
    nest(
      'backup',
      'Backup',
      [text('partner'), text('mode', { path: 'type', values: ['controller'] })],
      {
        when: { path: 'redundant', values: [true] },
      },
    ),
  ],
});

const pathsFor = (data: Record<string, unknown>) => {
  const found: string[] = [];
  walkFields(applicableFields(card.fields, data), (path) => found.push(path));
  return found;
};

describe('valueAtPath', () => {
  it('reads top-level and nested values', () => {
    const data = { type: 'io', input: { voltage: { value: 480 } } };
    expect(valueAtPath(data, 'type')).toBe('io');
    expect(valueAtPath(data, 'input.voltage')).toEqual({ value: 480 });
  });

  it('gives undefined for missing or non-object steps', () => {
    expect(valueAtPath({ type: 'io' }, 'input.voltage')).toBeUndefined();
    expect(valueAtPath({ type: 'io' }, 'type.length')).toBeUndefined();
    expect(valueAtPath({ list: ['a'] }, 'list.0')).toBeUndefined();
  });
});

describe('conditionMet', () => {
  it('matches strings and booleans only', () => {
    expect(conditionMet({ path: 'type', values: ['io'] }, { type: 'io' })).toBe(true);
    expect(conditionMet({ path: 'type', values: ['io'] }, { type: 'network' })).toBe(false);
    expect(conditionMet({ path: 'redundant', values: [true] }, { redundant: true })).toBe(true);
    expect(conditionMet({ path: 'type', values: ['io'] }, {})).toBe(false);
    expect(conditionMet({ path: 'type', values: ['io'] }, { type: ['io'] })).toBe(false);
  });
});

describe('applicableFields', () => {
  it('keeps the fields for the chosen card type', () => {
    expect(pathsFor({ type: 'network' })).toEqual(['type', 'redundant', 'name', 'ports']);
    expect(pathsFor({ type: 'io' })).toEqual(['type', 'redundant', 'name', 'ioType']);
  });

  it('leaves every conditional field out before the type is chosen', () => {
    expect(pathsFor({})).toEqual(['type', 'redundant', 'name']);
  });

  it('applies conditions inside conditional groups', () => {
    expect(pathsFor({ type: 'controller', redundant: true })).toEqual([
      'type',
      'redundant',
      'name',
      'ports',
      'backup',
      'backup.partner',
      'backup.mode',
    ]);
    expect(pathsFor({ type: 'io', redundant: true })).toContain('backup.partner');
    expect(pathsFor({ type: 'io', redundant: true })).not.toContain('backup.mode');
  });
});

describe('conditionProblems', () => {
  const problemsWith = (...fields: FieldDefinition[]) =>
    conditionProblems([cardType, redundant, ...fields]);

  it('accepts sound conditions', () => {
    expect(conditionProblems(card.fields)).toEqual([]);
  });

  it.each<[string, FieldDefinition[], string[]]>([
    [
      'a missing field',
      [text('x', { path: 'kind', values: ['a'] })],
      ['x: condition field "kind" not found'],
    ],
    ['itself', [text('x', { path: 'x', values: ['a'] })], ['x: a field cannot depend on itself']],
    [
      'a non-option value',
      [text('x', { path: 'type', values: ['plc'] })],
      ['x: "plc" is not an option of "type"'],
    ],
    [
      'a string for a yes/no field',
      [text('x', { path: 'redundant', values: ['yes'] })],
      ['x: "redundant" is yes/no, so its values must be true or false'],
    ],
    [
      'a text field',
      [text('name'), text('x', { path: 'name', values: ['a'] })],
      ['x: condition field "name" must be an enum or yes/no field'],
    ],
    [
      'no values',
      [text('x', { path: 'type', values: [] })],
      ['x: a condition needs at least one value'],
    ],
    [
      'a conditional field',
      [
        { ...redundant, id: 'spare', when: { path: 'type', values: ['io'] } },
        text('x', { path: 'spare', values: [true] }),
      ],
      ['x: condition field "spare" must not be conditional itself'],
    ],
  ])('rejects a condition on %s', (_name, fields, problems) => {
    expect(problemsWith(...fields)).toEqual(problems);
  });

  it('is run by defineClass', () => {
    expect(() =>
      defineClass({
        id: 'c',
        label: 'C',
        version: 1,
        parts: [text('x', { path: 'type', values: ['io'] })],
      }),
    ).toThrow(ClassDefinitionError);
  });
});
