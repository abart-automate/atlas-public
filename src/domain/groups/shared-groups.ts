/**
 * The shared field groups classes are composed from. Keep each group small and share only what is
 * identical today. Bump a group's version on every change; tests check each change against every
 * class that uses the group.
 *
 * Details the data model does not settle carry a `proposed` note for sign-off at gate G1.
 *
 * @packageDocumentation
 */
import type {
  EnumOption,
  FieldDefinition,
  MediaKind,
  MediaSlotField,
  NumberField,
  ReferenceField,
  SimpleFieldDefinition,
  TableField,
  TextField,
} from '../fields/field-definition.ts';
import type { SharedGroup } from '../schema/define-class.ts';

/** Every media kind: media fields accept photos, video and audio alike. */
const ALL_MEDIA: readonly MediaKind[] = ['image', 'video', 'audio'];

/** An optional field, shown. Classes make fields required through overrides. */
const optional = { required: false, hidden: false } as const;

function text(id: string, label: string, extra: Partial<TextField> = {}): TextField {
  return { id, type: 'text', label, ...optional, ...extra };
}

function number(id: string, label: string, unit: string, proposed?: string): NumberField {
  const field: NumberField = { id, type: 'number', label, unit, ...optional };
  return proposed === undefined ? field : { ...field, proposed };
}

function reference(id: string, label: string, target: string, dependsOn?: string): ReferenceField {
  const field: ReferenceField = {
    id,
    type: 'reference',
    label,
    target,
    multiple: false,
    ...optional,
  };
  return dependsOn === undefined ? field : { ...field, dependsOn };
}

function table(id: string, label: string, columns: readonly SimpleFieldDefinition[]): TableField {
  return { id, type: 'table', label, columns, ...optional };
}

/** Options from `[value, label]` pairs. */
function options(...pairs: readonly (readonly [string, string])[]): readonly EnumOption[] {
  return pairs.map(([value, label]) => ({ value, label }));
}

/** Name, description and notes: every class. Name is required everywhere. */
export const identity: SharedGroup = {
  id: 'identity',
  label: 'General',
  version: 1,
  fields: [
    text('name', 'Name', { required: true }),
    { id: 'description', type: 'longText', label: 'Description', ...optional },
    { id: 'notes', type: 'longText', label: 'Notes', ...optional },
  ],
};

/**
 * Where a record sits: every class below Project includes the subset it needs. Pick-lists of
 * Panel, Power and Safety Circuit are filtered by the chosen Area.
 */
export const placement: SharedGroup = {
  id: 'placement',
  label: 'Location',
  version: 1,
  fields: [
    reference('area', 'Area', 'area'),
    reference('panel', 'Panel', 'panel', 'area'),
    reference('safetyCircuit', 'Safety circuit', 'safetyCircuit', 'area'),
    reference('power', 'Power', 'power', 'area'),
  ],
};

/** Who made it and which part it is. Classes hide what they do not need (often firmware). */
export const productIdentity: SharedGroup = {
  id: 'productIdentity',
  label: 'Product',
  version: 1,
  fields: [
    text('manufacturer', 'Manufacturer'),
    text('partNumber', 'Part number'),
    text('firmware', 'Firmware'),
    text('drawingSet', 'Drawing set', { help: 'File name of the drawing set' }),
  ],
};

/** Supply or output rating: Power input and output, Panel nameplate. */
export const electricalRating: SharedGroup = {
  id: 'electricalRating',
  label: 'Electrical rating',
  version: 1,
  fields: [
    number('voltage', 'Voltage', 'V'),
    {
      id: 'phase',
      type: 'enum',
      label: 'Phase',
      options: options(['single', 'Single-phase AC'], ['three', 'Three-phase AC'], ['dc', 'DC']),
      ...optional,
      proposed: 'Options: single-phase AC, three-phase AC, DC',
    },
    number('amperage', 'Amperage', 'A'),
    {
      id: 'circuitProtection',
      type: 'enum',
      label: 'Circuit protection',
      options: options(
        ['breaker', 'Circuit breaker'],
        ['fuse', 'Fuse'],
        ['mcp', 'Motor circuit protector'],
        ['none', 'None'],
        ['other', 'Other'],
      ),
      ...optional,
      proposed:
        'Type: pick-list (circuit breaker, fuse, motor circuit protector, none, other); its rating goes in notes',
    },
  ],
};

/**
 * Size and clearance, in the project's units. With `backpanel`, also the back panel's height and
 * width (Control Panel).
 */
export function physicalSizing({ backpanel = false } = {}): SharedGroup {
  const fields: FieldDefinition[] = [
    { id: 'size', type: 'dimensions', label: 'Size (H × W × D)', ...optional },
    { id: 'clearance', type: 'clearance', label: 'Clearance', ...optional },
  ];
  if (backpanel) {
    fields.push({ id: 'backpanel', type: 'dimensions', label: 'Back panel (H × W)', ...optional });
  }
  return { id: 'physicalSizing', label: 'Size and clearance', version: 1, fields };
}

/** `doorsClosed` → `Doors closed`. */
function labelFromId(id: string): string {
  const words = id.replace(/([A-Z])/g, ' $1').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function mediaSlot(id: string, label: string): MediaSlotField {
  return { id, type: 'mediaSlot', label, accepts: ALL_MEDIA, ...optional };
}

/**
 * Named media slots plus `otherMedia`, which every class has. Classes set minimums through
 * overrides (`minCount` and `required`).
 */
export function mediaSet(slots: readonly string[]): SharedGroup {
  return {
    id: 'mediaSet',
    label: 'Photos and media',
    version: 1,
    fields: [
      ...slots.map((slot) => mediaSlot(slot, labelFromId(slot))),
      mediaSlot('otherMedia', 'Other media'),
    ],
  };
}

/**
 * Network ports. Each port row holds its number, its network and the parameters that network's
 * protocol asks for. `switchLinks` shows which switch ports link here, from the link index.
 */
export const ports: SharedGroup = {
  id: 'ports',
  label: 'Ports',
  version: 1,
  fields: [
    { id: 'ports', type: 'ports', label: 'Ports', ...optional },
    {
      id: 'switchLinks',
      type: 'derived',
      label: 'Switch links',
      ...optional,
      proposed: 'Shown as one derived field listing every linked switch port',
    },
  ],
};

/** Wiring labels: one row per terminal. Rows keep stable IDs for future point-to-point links. */
export const wiring: SharedGroup = {
  id: 'wiring',
  label: 'Wiring',
  version: 1,
  fields: [
    table('wiring', 'Wiring', [
      text('terminal', 'Terminal'),
      text('wireLabel', 'Wire label'),
      text('note', 'Note'),
    ]),
  ],
};

/** Device parameters, such as drive settings: one row per parameter. */
export const parameters: SharedGroup = {
  id: 'parameters',
  label: 'Parameters',
  version: 1,
  fields: [
    table('parameters', 'Parameters', [
      text('nameOrNumber', 'Name or number'),
      text('value', 'Value'),
      text('note', 'Note'),
    ]),
  ],
};

/** The VLANs a switch carries. */
export const vlanList: SharedGroup = {
  id: 'vlanList',
  label: 'VLANs',
  version: 1,
  fields: [
    {
      ...table('vlanList', 'VLANs', [
        { id: 'vlanId', type: 'number', label: 'VLAN ID', ...optional },
        text('description', 'Description'),
      ]),
      proposed: 'VLAN ID is a plain number; the 1–4094 range is not checked',
    },
  ],
};

/** Every static shared group; `physicalSizing` and `mediaSet` are built per class. */
export const SHARED_GROUPS: readonly SharedGroup[] = [
  identity,
  placement,
  productIdentity,
  electricalRating,
  ports,
  wiring,
  parameters,
  vlanList,
];
