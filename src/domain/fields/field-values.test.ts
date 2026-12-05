import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  FIELD_TYPES,
  MEDIA_KINDS,
  SIMPLE_FIELD_TYPES,
  type FieldDefinition,
  type FieldDefinitionOf,
  type FieldType,
} from './field-definition.ts';
import type { FieldValue, FieldValueMap, NumberValue, SimpleValue } from './field-values.ts';

describe('field types', () => {
  it('lists each type once', () => {
    expect(new Set(FIELD_TYPES).size).toBe(FIELD_TYPES.length);
    expect(new Set(MEDIA_KINDS).size).toBe(MEDIA_KINDS.length);
  });

  it('has simple types that are all field types', () => {
    for (const type of SIMPLE_FIELD_TYPES) expect(FIELD_TYPES).toContain(type);
  });

  it('gives every field type a value type and a definition', () => {
    expectTypeOf<keyof FieldValueMap>().toEqualTypeOf<FieldType>();
    expectTypeOf<FieldDefinition['type']>().toEqualTypeOf<FieldType>();
  });

  it('maps types to their values', () => {
    expectTypeOf<FieldValue<'number'>>().toEqualTypeOf<NumberValue>();
    expectTypeOf<FieldValue<'reference'>>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<SimpleValue>().toEqualTypeOf<string | NumberValue | boolean>();
    expectTypeOf<FieldDefinitionOf<'enum'>>().toHaveProperty('options');
  });
});
