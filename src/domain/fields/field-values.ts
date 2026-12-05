/**
 * The stored value of each field type.
 *
 * @packageDocumentation
 */
import type { FieldType, SimpleFieldType } from './field-definition.ts';

/** A number with the unit it was entered in. */
export interface NumberValue {
  readonly value: number;
  readonly unit?: string;
}

/** Height × width, with an optional depth, in the project's units. */
export interface DimensionsValue {
  readonly h: number;
  readonly w: number;
  readonly d?: number;
}

/** Clearance on six sides, in the project's units. */
export interface ClearanceValue {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly front: number;
  readonly back: number;
}

/** The value of a simple field: a table cell or a user attribute. */
export type SimpleValue = FieldValueMap[SimpleFieldType];

/**
 * One table row. `id` is stable for the row's lifetime, so later features (such as point-to-point
 * wiring) can point at a row without a migration. Cells are keyed by column ID.
 */
export interface TableRow {
  readonly id: string;
  readonly [columnId: string]: SimpleValue;
}

/** One network port. `params` holds the values of the network protocol's port fields. */
export interface PortRow {
  readonly id: string;
  /** Port number as printed on the equipment, such as `1` or `A2`. */
  readonly number: string;
  /** ID of the Network record the port is on. */
  readonly networkId: string;
  readonly params: Readonly<Record<string, SimpleValue>>;
}

/**
 * A link from a switch port to a port elsewhere: a Device or Card port, or another switch's port
 * (an uplink). Stored once, on the switch port; the other side is derived from an index.
 */
export interface PortLink {
  readonly recordId: string;
  readonly portId: string;
}

/** One switch port. */
export interface SwitchPortRow {
  readonly id: string;
  /** Port number as printed on the switch, such as `1` or `Gi1/0/3`. */
  readonly number: string;
  /** VLAN the port is on, 1–4094. */
  readonly vlanId?: number;
  readonly link?: PortLink;
}

/** The values inside a group, keyed by field ID. */
export type GroupValue = Readonly<Record<string, unknown>>;

/** Maps each field type to the type of its stored value. */
export interface FieldValueMap {
  text: string;
  longText: string;
  number: NumberValue;
  /** The `value` of the chosen option. */
  enum: string;
  boolean: boolean;
  /** IDs of the linked records. A single reference is a list of one. */
  reference: readonly string[];
  dimensions: DimensionsValue;
  clearance: ClearanceValue;
  table: readonly TableRow[];
  /** Media IDs, in display order. */
  mediaSlot: readonly string[];
  ports: readonly PortRow[];
  switchPorts: readonly SwitchPortRow[];
  /** IDs of the child records. */
  children: readonly string[];
  /** Derived values are computed when shown and never stored. */
  derived: undefined;
  group: GroupValue;
}

/** The stored value of a field of type `T`. */
export type FieldValue<T extends FieldType = FieldType> = FieldValueMap[T];
