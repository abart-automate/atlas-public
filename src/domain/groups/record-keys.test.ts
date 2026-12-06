import { describe, expect, it } from 'vitest';
import { identity, placement } from './shared-groups.ts';
import { RECORD_KEY_FIELDS, recordKeys } from './record-keys.ts';

describe('recordKeys', () => {
  it('reads the name, Area and Panel of a record', () => {
    expect(recordKeys({ name: 'Pump 1', area: ['a1'], panel: ['p1'], notes: 'x' })).toEqual({
      name: 'Pump 1',
      areaId: 'a1',
      panelId: 'p1',
    });
  });

  it('leaves out what is missing or malformed', () => {
    expect(recordKeys({})).toEqual({ name: '' });
    expect(recordKeys({ name: 3, area: [], panel: 'p1' })).toEqual({ name: '' });
    expect(recordKeys({ area: [7] })).toEqual({ name: '' });
  });

  it('names fields of the identity and placement groups', () => {
    expect(identity.fields.map((f) => f.id)).toContain(RECORD_KEY_FIELDS.name);
    const placementIds = placement.fields.map((f) => f.id);
    expect(placementIds).toContain(RECORD_KEY_FIELDS.area);
    expect(placementIds).toContain(RECORD_KEY_FIELDS.panel);
  });
});
