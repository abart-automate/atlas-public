/**
 * Settings and user attribute definitions: required overrides, list columns, collapsed sections,
 * theme, and each class's user attributes. Also gives the effective definition of a class (its
 * attributes added and overrides applied), which validation and completion use.
 *
 * A change to a class's list columns, overrides or attributes rebuilds that class's summaries in
 * the same transaction, so lists always show what the settings say.
 *
 * The user name and device ID are settings too, kept by the session (see `session.ts`).
 *
 * @packageDocumentation
 */
import {
  effectiveClass,
  findField,
  requirementOverrideSchema,
  userAttributeSchema,
  withOverride,
  withoutOverride,
  withUserAttributes,
  type ClassDefinition,
  type ClassRegistry,
  type EffectiveDefinition,
  type RequirementOverride,
  type RequirementOverrides,
  type UserAttribute,
  type UserAttributes,
} from '../domain/index.ts';
import type { AtlasDatabase } from './database.ts';
import { derivedTables, refreshSummaries, type DerivedContext } from './derived-stores.ts';
import type { RecordSchema } from './stored-records.ts';
import type { SummaryShape } from './summaries.ts';

/** Settings keys, one row each; per-class settings are maps keyed by class ID. */
export const SETTING_KEYS = {
  requiredOverrides: 'requiredOverrides',
  listColumns: 'listColumns',
  collapsedSections: 'collapsedSections',
  theme: 'theme',
  currentProject: 'currentProject',
} as const;

/** The app's colour themes: follow the phone, or always light or dark. */
export const THEMES = ['system', 'light', 'dark'] as const;

/** One of {@link THEMES}. */
export type Theme = (typeof THEMES)[number];

type StringLists = Readonly<Record<string, readonly string[]>>;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A stored map of class ID → list of strings; anything malformed reads as empty. */
function stringLists(value: unknown): StringLists {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string[]] =>
        Array.isArray(entry[1]) && entry[1].every((item) => typeof item === 'string'),
    ),
  );
}

/** The `id` of a stored attribute entry, if it has one. */
function idOf(entry: unknown): unknown {
  return isRecord(entry) ? entry['id'] : undefined;
}

/** Reads and writes settings. Each write is one transaction, with any summaries it rebuilds. */
export class SettingsRepository {
  readonly #db: AtlasDatabase;
  readonly #schema: RecordSchema;

  constructor(db: AtlasDatabase, schema: RecordSchema) {
    this.#db = db;
    this.#schema = schema;
  }

  /** The record classes these settings apply to. */
  get #classes(): ClassRegistry {
    return this.#schema.classes;
  }

  /** Every required override, keyed `classId.fieldPath`. */
  async overrides(): Promise<RequirementOverrides> {
    const value = await this.#get(SETTING_KEYS.requiredOverrides);
    return isRecord(value) ? value : {};
  }

  /**
   * Overrides whether the field at `path` of `classId` is required (and for lists, how many
   * items). The field must exist in the class, user attributes included.
   */
  async setOverride(classId: string, path: string, override: RequirementOverride): Promise<void> {
    requirementOverrideSchema.parse(override);
    const { definition } = await this.effectiveDefinition(classId);
    if (findField(definition.fields, path) === undefined) {
      throw new Error(`"${path}" is not a field of ${classId}`);
    }
    await this.#changeClass(classId, async () => {
      const next = withOverride(await this.overrides(), classId, path, override);
      await this.#put(SETTING_KEYS.requiredOverrides, next);
    });
  }

  /** "Reset to default": deletes the override for `classId` and `path`. */
  async resetOverride(classId: string, path: string): Promise<void> {
    await this.#changeClass(classId, async () => {
      const next = withoutOverride(await this.overrides(), classId, path);
      await this.#put(SETTING_KEYS.requiredOverrides, next);
    });
  }

  /** The field paths shown as list columns for `classId`, in order. */
  async listColumns(classId: string): Promise<readonly string[]> {
    return stringLists(await this.#get(SETTING_KEYS.listColumns))[classId] ?? [];
  }

  /** Sets the list columns of `classId`: field paths of the class, user attributes included. */
  async setListColumns(classId: string, paths: readonly string[]): Promise<void> {
    const { definition } = await this.effectiveDefinition(classId);
    const unknown = paths.filter((path) => findField(definition.fields, path) === undefined);
    if (unknown.length > 0) throw new Error(`Not fields of ${classId}: ${unknown.join(', ')}`);
    await this.#changeClass(classId, () => this.#setList(SETTING_KEYS.listColumns, classId, paths));
  }

  /** The IDs of the form sections the user collapsed for `classId`. */
  async collapsedSections(classId: string): Promise<readonly string[]> {
    return stringLists(await this.#get(SETTING_KEYS.collapsedSections))[classId] ?? [];
  }

  /** Sets which form sections of `classId` are collapsed. */
  async setCollapsedSections(classId: string, sectionIds: readonly string[]): Promise<void> {
    await this.#setList(SETTING_KEYS.collapsedSections, classId, sectionIds);
  }

  /** The colour theme; `system` until the user picks one. */
  async theme(): Promise<Theme> {
    const value = await this.#get(SETTING_KEYS.theme);
    return THEMES.find((theme) => theme === value) ?? 'system';
  }

  /** Sets the colour theme. */
  async setTheme(theme: Theme): Promise<void> {
    if (!THEMES.includes(theme)) throw new Error(`Unknown theme "${theme}"`);
    await this.#put(SETTING_KEYS.theme, theme);
  }

  /**
   * The project the app opens on: the one last opened on this phone (DECISIONS › Phase 5
   * planning). It may since have been deleted; the caller checks.
   */
  async currentProject(): Promise<string | undefined> {
    const value = await this.#get(SETTING_KEYS.currentProject);
    return typeof value === 'string' && value !== '' ? value : undefined;
  }

  /** Remembers the project the app opens on; `undefined` forgets it. */
  async setCurrentProject(projectId: string | undefined): Promise<void> {
    await this.#put(SETTING_KEYS.currentProject, projectId ?? '');
  }

  /** Every class's user attribute definitions, in display order, as stored. */
  async userAttributes(): Promise<UserAttributes> {
    const rows = await this.#db.userAttributes.toArray();
    return Object.fromEntries(rows.map((row) => [row.classId, row.attributes]));
  }

  /**
   * Adds a user attribute to `classId`, or changes one with the same ID. An ID is never reused,
   * so a retired attribute cannot be replaced, and a type never changes. The attribute must be
   * sound (checked like any field).
   */
  async saveUserAttribute(classId: string, attribute: UserAttribute): Promise<void> {
    const definition = this.classDefinition(classId);
    const parsed = userAttributeSchema.parse(attribute);
    await this.#changeClass(classId, async () => {
      const current = await this.#attributesOf(classId);
      const index = current.findIndex((a) => idOf(a) === parsed.id);
      const stored = userAttributeSchema.safeParse(current[index]);
      const existing = stored.success ? stored.data : undefined;
      if (existing?.retired === true) throw new Error(`Attribute "${parsed.id}" was retired`);
      if (existing !== undefined && existing.type !== parsed.type) {
        throw new Error(`Attribute "${parsed.id}" cannot change type`);
      }
      const next =
        index === -1 ? [...current, parsed] : current.map((a, i) => (i === index ? parsed : a));
      // Only problems this save introduces block it; an entry already damaged stays reported.
      const known = new Set(withUserAttributes(definition, { [classId]: current }).problems);
      const added = withUserAttributes(definition, { [classId]: next }).problems.filter(
        (problem) => !known.has(problem),
      );
      if (added.length > 0) throw new Error(`Attribute not saved: ${added.join('; ')}`);
      await this.#db.userAttributes.put({ classId, attributes: next });
    });
  }

  /**
   * Retires a user attribute: hidden from forms, its values kept and still valid, its ID never
   * reused (DECISIONS › Removing a user attribute).
   */
  async retireUserAttribute(classId: string, attributeId: string): Promise<void> {
    await this.#changeClass(classId, async () => {
      const current = await this.#attributesOf(classId);
      if (!current.some((a) => idOf(a) === attributeId)) {
        throw new Error(`No attribute "${attributeId}" on ${classId}`);
      }
      const next = current.map((a) =>
        idOf(a) === attributeId && isRecord(a) ? { ...a, retired: true } : a,
      );
      await this.#db.userAttributes.put({ classId, attributes: next });
    });
  }

  /**
   * The definition records of `classId` are validated and counted against: user attributes added
   * and required overrides applied. Settings that cannot apply are reported in `problems`.
   */
  async effectiveDefinition(classId: string): Promise<EffectiveDefinition> {
    const definition = this.classDefinition(classId);
    const [attributes, overrides] = await Promise.all([this.userAttributes(), this.overrides()]);
    return effectiveClass(definition, attributes, overrides);
  }

  /** What summaries of `classId` are built from: its effective definition and list columns. */
  async summaryShape(classId: string): Promise<SummaryShape> {
    const [{ definition }, columns] = await Promise.all([
      this.effectiveDefinition(classId),
      this.listColumns(classId),
    ]);
    return { definition, columns };
  }

  /**
   * Rewrites the summary of every live record of `classId`, in every project, with their
   * families' and the roll-ups they count in. A record that cannot be read keeps the summary it
   * had; reading it reports the problem.
   */
  async rebuildSummaries(classId: string): Promise<void> {
    const db = this.#db;
    await db.transaction('rw', derivedTables(db), async () => {
      const ids = await db.records.filter((row) => row.classId === classId).primaryKeys();
      await refreshSummaries(this.derivedContext(), ids);
    });
  }

  /** What the derived stores are built with: summaries read these settings. */
  derivedContext(): DerivedContext {
    return { db: this.#db, schema: this.#schema, shapeOf: (id) => this.summaryShape(id) };
  }

  /** The shipped class `classId`; an unknown class is a programming error. */
  classDefinition(classId: string): ClassDefinition {
    const definition = this.#classes.get(classId);
    if (definition === undefined) throw new Error(`Unknown class "${classId}"`);
    return definition;
  }

  /**
   * The stored attributes of `classId`, as stored. Malformed entries are kept (and reported when
   * applied) rather than dropped, so a save never loses data it cannot read.
   */
  async #attributesOf(classId: string): Promise<readonly unknown[]> {
    return (await this.#db.userAttributes.get(classId))?.attributes ?? [];
  }

  /** Runs `change` to the settings of `classId`, then rebuilds its summaries, as one transaction. */
  async #changeClass(classId: string, change: () => Promise<void>): Promise<void> {
    const db = this.#db;
    await db.transaction('rw', derivedTables(db), async () => {
      await change();
      await this.rebuildSummaries(classId);
    });
  }

  async #setList(key: string, classId: string, items: readonly string[]): Promise<void> {
    await this.#db.transaction('rw', this.#db.settings, async () => {
      const lists = stringLists(await this.#get(key));
      await this.#put(key, { ...lists, [classId]: [...items] });
    });
  }

  async #get(key: string): Promise<unknown> {
    return (await this.#db.settings.get(key))?.value;
  }

  async #put(key: string, value: unknown): Promise<void> {
    await this.#db.settings.put({ key, value });
  }
}
