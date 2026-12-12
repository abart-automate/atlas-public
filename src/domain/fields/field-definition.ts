/**
 * Field definitions: the data that describes one field of a class. Classes, the UI, validation,
 * completion and export all read these; none of them knows a class by name.
 *
 * @packageDocumentation
 */

/** Every field type, in one list so registries can be checked for completeness. */
export const FIELD_TYPES = [
  'text',
  'longText',
  'number',
  'enum',
  'boolean',
  'reference',
  'dimensions',
  'clearance',
  'table',
  'mediaSlot',
  'ports',
  'switchPorts',
  'children',
  'derived',
  'group',
] as const;

/** The name of a field type. */
export type FieldType = (typeof FIELD_TYPES)[number];

/** The field types a table column or a user attribute may use. */
export const SIMPLE_FIELD_TYPES = ['text', 'longText', 'number', 'enum', 'boolean'] as const;

/** The name of a simple field type. */
export type SimpleFieldType = (typeof SIMPLE_FIELD_TYPES)[number];

/** The kinds of media a media slot can accept. */
export const MEDIA_KINDS = ['image', 'video', 'audio'] as const;

/** A kind of media. */
export type MediaKind = (typeof MEDIA_KINDS)[number];

/**
 * A condition on another field of the same record: met when the field at `path` (from the record
 * root, such as `type`) holds one of `values`.
 */
export interface FieldCondition {
  readonly path: string;
  readonly values: readonly (string | boolean)[];
}

/** What every field definition has, whatever its type. */
interface FieldBase<T extends FieldType> {
  /** Permanent ID: never renamed or reused once shipped. Labels may change instead. */
  readonly id: string;
  readonly type: T;
  /** Label shown to the user. */
  readonly label: string;
  /** Whether the field counts toward completion by default. Users can override it. */
  readonly required: boolean;
  /** Hidden fields are stored but not shown. */
  readonly hidden: boolean;
  /** For list-valued fields: how many items make the field complete. */
  readonly minCount?: number;
  /** Optional help text shown with the field. */
  readonly help?: string;
  /**
   * What about this field is proposed rather than settled (options, units, type), for the product
   * owner to confirm. Removed once confirmed (all were, at gate G1).
   */
  readonly proposed?: string;
  /** When set, the field applies only while the condition is met; otherwise it is neither
   * validated nor counted. */
  readonly when?: FieldCondition;
  /**
   * Once it holds a value, an edit may not change or clear it (a Network's protocol, so its ports'
   * parameters never go stale; DECISIONS › Fixed protocol). A record saved without one may still
   * get one later.
   */
  readonly fixed?: boolean;
}

/**
 * A format a text field's value should have, such as an IPv4 address. Text that fails it is a
 * warning, never an error (DECISIONS › IP format).
 */
export type TextFormat = 'ipv4' | 'subnetMask';

/** A single-line text field. */
export interface TextField extends FieldBase<'text'> {
  /** The format its text should have; any text is accepted, with a warning when it fails. */
  readonly format?: TextFormat;
}

/** A multi-line text field. */
export type LongTextField = FieldBase<'longText'>;

/** A number with an optional unit. */
export interface NumberField extends FieldBase<'number'> {
  /** Fixed unit, such as `V`. When absent, lengths take the project's units setting. */
  readonly unit?: string;
  /** Number a new record starts with, such as VLAN 1 on an Ethernet network. Users can change it. */
  readonly default?: number;
  /** Lowest value accepted, inclusive. */
  readonly min?: number;
  /** Highest value accepted, inclusive. */
  readonly max?: number;
  /** Whether only whole numbers are accepted. */
  readonly integer?: boolean;
}

/** The limits of a VLAN ID (IEEE 802.1Q), shared by every field that holds one. */
export const VLAN_ID_LIMITS = { min: 1, max: 4094, integer: true } as const;

/** One option of an enum field. The `value` is permanent; the label may change. */
export interface EnumOption {
  readonly value: string;
  readonly label: string;
}

/** A pick-list field. */
export interface EnumField extends FieldBase<'enum'> {
  readonly options: readonly EnumOption[];
  /** Option value a new record starts with, such as inches for units. */
  readonly default?: string;
}

/** A yes/no field. */
export type BooleanField = FieldBase<'boolean'>;

/** A link to one or more records of another class. */
export interface ReferenceField extends FieldBase<'reference'> {
  /** Class ID of the linked records. */
  readonly target: string;
  /** Path of another reference field that filters the options, such as Panel by Area. */
  readonly dependsOn?: string;
  /** Whether more than one record may be linked. */
  readonly multiple: boolean;
}

/** Height × width, with an optional depth. */
export type DimensionsField = FieldBase<'dimensions'>;

/** Clearance on six sides. */
export type ClearanceField = FieldBase<'clearance'>;

/** A field of a simple type: a table column or a user attribute. */
export type SimpleFieldDefinition =
  TextField | LongTextField | NumberField | EnumField | BooleanField;

/** A table whose rows each have a stable ID. */
export interface TableField extends FieldBase<'table'> {
  readonly columns: readonly SimpleFieldDefinition[];
}

/** An ordered list of media items. */
export interface MediaSlotField extends FieldBase<'mediaSlot'> {
  readonly accepts: readonly MediaKind[];
}

/** Network ports; their parameters come from the selected network's protocol. */
export interface PortsField extends FieldBase<'ports'> {
  /** Most ports allowed, such as 1 for a switch's management port. */
  readonly maxCount?: number;
}

/** A switch's ports, each on a VLAN and optionally linked to one port elsewhere. */
export type SwitchPortsField = FieldBase<'switchPorts'>;

/** Child records owned by this record, such as the Cards in a Controller. */
export interface ChildrenField extends FieldBase<'children'> {
  /** Class ID of the children. */
  readonly childClass: string;
}

/** A computed value: shown, never stored or counted. */
export type DerivedField = FieldBase<'derived'>;

/** Nested fields, at most two levels deep. */
export interface GroupField extends FieldBase<'group'> {
  readonly fields: readonly FieldDefinition[];
}

/** The definition of one field, discriminated by `type`. */
export type FieldDefinition =
  | SimpleFieldDefinition
  | ReferenceField
  | DimensionsField
  | ClearanceField
  | TableField
  | MediaSlotField
  | PortsField
  | SwitchPortsField
  | ChildrenField
  | DerivedField
  | GroupField;

/** The definition for one field type. */
export type FieldDefinitionOf<T extends FieldType> = Extract<FieldDefinition, { type: T }>;
