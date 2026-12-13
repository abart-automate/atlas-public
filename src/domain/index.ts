/**
 * Domain layer: pure TypeScript schema registry, field types, class definitions, validation, completion, relationships and merge; no React, Dexie or DOM.
 *
 * @packageDocumentation
 */
export * from './fields/field-definition.ts';
export type * from './fields/field-values.ts';
export * from './fields/field-type-registry.ts';
export * from './fields/media-kinds.ts';
export * from './fields/check-definition.ts';
export * from './schema/define-class.ts';
export * from './schema/field-tree.ts';
export * from './schema/conditions.ts';
export * from './schema/field-change.ts';
export * from './schema/requirement-overrides.ts';
export * from './schema/user-attributes.ts';
export * from './schema/effective-class.ts';
export * from './schema/migrations.ts';
export * from './groups/shared-groups.ts';
export * from './groups/record-keys.ts';
export * from './protocols/protocol-registry.ts';
export * from './protocols/protocols.ts';
export * from './protocols/ipv4.ts';
export * from './protocols/addressing.ts';
export * from './classes/site-classes.ts';
export * from './classes/equipment-classes.ts';
export * from './schema/class-registry.ts';
export * from './classes/device-classes.ts';
export * from './classes/class-registry.ts';
export * from './classes/navigation.ts';
export * from './classes/list-cards.ts';
export * from './validation/validate-record.ts';
export * from './completion/completion.ts';
export * from './relationships/record-links.ts';
export * from './relationships/record-ports.ts';
export * from './validation/network-checks.ts';
export * from './classes/record-context.ts';
export * from './classes/migrations.ts';
export * from './catalogue/render-catalogue.ts';
export * from './record-envelope.ts';
export * from './media/media-item.ts';
export * from './media/media-slots.ts';
export * from './media/exif.ts';
export * from './text/natural-sort.ts';
export * from './relationships/export-scope.ts';
export * from './media/export-size.ts';
export * from './merge/merge-records.ts';
export * from './merge/merge-attributes.ts';
export * from './report/report-sheets.ts';
