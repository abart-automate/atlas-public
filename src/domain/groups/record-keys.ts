/**
 * The keys lists group and sort records by: the name from `identity` and the Area and Panel from
 * `placement`. Read from the shared groups' field IDs, so no class is named.
 *
 * @packageDocumentation
 */

/** A record's name, and the Area and Panel it sits in when its class has them. */
export interface RecordKeys {
  readonly name: string;
  readonly areaId?: string;
  readonly panelId?: string;
}

/** Field IDs of the keys, from the `identity` and `placement` groups. */
export const RECORD_KEY_FIELDS = { name: 'name', area: 'area', panel: 'panel' } as const;

/** The keys of a record holding `values`; a missing or malformed value is left out (name: ''). */
export function recordKeys(values: Readonly<Record<string, unknown>>): RecordKeys {
  const name = values[RECORD_KEY_FIELDS.name];
  const areaId = firstId(values[RECORD_KEY_FIELDS.area]);
  const panelId = firstId(values[RECORD_KEY_FIELDS.panel]);
  return {
    name: typeof name === 'string' ? name : '',
    ...(areaId === undefined ? {} : { areaId }),
    ...(panelId === undefined ? {} : { panelId }),
  };
}

/** The first ID of a reference value (a list of IDs). */
function firstId(value: unknown): string | undefined {
  const first: unknown = Array.isArray(value) ? value[0] : undefined;
  return typeof first === 'string' ? first : undefined;
}
