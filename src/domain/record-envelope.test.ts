import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { recordEnvelopeSchema, type RecordEnvelope } from './record-envelope.ts';

const valid: RecordEnvelope = {
  id: '0193a5b2-7c00-7000-8000-000000000001',
  projectId: '0193a5b2-7c00-7000-8000-000000000002',
  classId: 'panel',
  schemaVersion: 1,
  data: { name: 'MCC-1' },
  userData: {},
  createdAt: '2026-12-05T10:00:00.000Z',
  createdBy: 'Sam Tech',
  updatedAt: '2026-12-05T10:05:00+01:00',
  updatedBy: 'Sam Tech',
  deviceId: 'device-1',
  stamps: { name: '2026-12-05T10:00:00.000Z' },
  deleted: false,
};

describe('recordEnvelopeSchema', () => {
  it('accepts a valid envelope unchanged', () => {
    expect(recordEnvelopeSchema.parse(valid)).toEqual(valid);
  });

  it('rejects unknown keys instead of dropping them', () => {
    expect(recordEnvelopeSchema.safeParse({ ...valid, extra: 1 }).success).toBe(false);
  });

  it.each([
    ['an empty id', { id: '' }],
    ['a zero schema version', { schemaVersion: 0 }],
    ['a fractional schema version', { schemaVersion: 1.5 }],
    ['a time that is not ISO', { createdAt: '5 Dec 2026' }],
    ['a stamp that is not a time', { stamps: { name: 'yesterday' } }],
    ['a non-boolean tombstone', { deleted: 'no' }],
  ])('rejects %s', (_name, change) => {
    expect(recordEnvelopeSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });

  it('rejects a missing key', () => {
    const missing: Partial<RecordEnvelope> = { ...valid };
    delete missing.deviceId;
    expect(recordEnvelopeSchema.safeParse(missing).success).toBe(false);
  });

  it('accepts any well-formed envelope', () => {
    const time = fc
      .date({ min: new Date('2000-01-01'), max: new Date('2100-01-01'), noInvalidDate: true })
      .map((date) => date.toISOString());
    const envelope = fc.record({
      id: fc.uuid({ version: 7 }),
      projectId: fc.uuid({ version: 7 }),
      classId: fc.string({ minLength: 1 }),
      schemaVersion: fc.integer({ min: 1, max: 1000 }),
      data: fc.dictionary(fc.string(), fc.jsonValue()),
      userData: fc.dictionary(fc.string(), fc.jsonValue()),
      createdAt: time,
      createdBy: fc.string(),
      updatedAt: time,
      updatedBy: fc.string(),
      deviceId: fc.string({ minLength: 1 }),
      stamps: fc.dictionary(fc.string(), time),
      deleted: fc.boolean(),
    });
    fc.assert(fc.property(envelope, (record) => recordEnvelopeSchema.safeParse(record).success));
  });
});
