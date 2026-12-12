/**
 * Record checks against stored data: the validator given a lookup of stored records (for link
 * targets, filters and cycles) and the Networks ports are on. Warnings are never stored; they are
 * worked out when asked, so they are never stale (DECISIONS › Warnings on demand).
 *
 * @packageDocumentation
 */
import {
  networkFacts,
  recordKeys,
  recordLinks,
  recordPorts,
  recordValidationContext,
  recordValues,
  validateRecord,
  valueAtPath,
  walkFields,
  type ClassDefinition,
  type LinkedRecord,
  type NetworkFacts,
  type ProtocolRegistry,
  type RecordValidation,
} from '../domain/index.ts';
import type { AtlasDatabase, RecordRow } from './database.ts';
import { NetworkQueries, portsByNetwork } from './networks.ts';
import type { SettingsRepository } from './settings-repository.ts';
import {
  currentRecord,
  readableRecord,
  StoredRecordError,
  type RecordSchema,
} from './stored-records.ts';

/** The issues of one record, for a project-wide list. */
export interface RecordIssues extends RecordValidation {
  readonly recordId: string;
  readonly classId: string;
  /** The record's name; empty when it has none or cannot be read. */
  readonly name: string;
}

/** What the checks read: the database, the schema, the protocols and the settings. */
export interface RecordChecksContext {
  readonly db: AtlasDatabase;
  readonly schema: RecordSchema;
  readonly protocols: ProtocolRegistry;
  readonly settings: SettingsRepository;
  readonly networks: NetworkQueries;
}

/** Validates records against what is stored, one at a time or a whole project. */
export class RecordChecks {
  readonly #context: RecordChecksContext;

  constructor(context: RecordChecksContext) {
    this.#context = context;
  }

  /**
   * Validates record `id` of `definition` holding `values` (its new values, before they are
   * written) against stored records: the records it links to, the chain of its own class it
   * nests in (cycles), and the Networks its ports are on with the ports stored there.
   */
  async values(
    definition: ClassDefinition,
    id: string,
    values: Readonly<Record<string, unknown>>,
  ): Promise<RecordValidation> {
    const known = await this.#linked(definition, id, values);
    const networkIds = recordPorts(definition, values).flatMap((port) =>
      port.networkId === '' ? [] : [port.networkId],
    );
    const facts = await this.#context.networks.facts(networkIds);
    return this.#validate(definition, id, values, known, facts);
  }

  /**
   * The errors and warnings of stored record `id` now, against current data: what the form shows
   * when it opens the record. A tombstoned record has none.
   */
  async record(id: string): Promise<RecordValidation> {
    const row = await this.#context.db.records.get(id);
    if (row === undefined) throw new Error(`No record ${id}`);
    const record = currentRecord(this.#context.schema, row);
    if (record.deleted) return { errors: [], warnings: [] };
    const { definition } = await this.#context.settings.effectiveDefinition(record.classId);
    return this.values(definition, record.id, recordValues(record));
  }

  /**
   * Every live record of `projectId` with an error or a warning, in stored order, for an issues
   * list. Reads the project once and checks in memory. A record that cannot be read is listed
   * with the reason as its error.
   */
  async project(projectId: string): Promise<RecordIssues[]> {
    const { db, schema, protocols, settings } = this.#context;
    const rows = await db.records.where('projectId').equals(projectId).toArray();
    const issues: RecordIssues[] = [];
    const live: RecordRow[] = [];
    for (const row of rows) {
      try {
        const record = currentRecord(schema, row);
        if (!record.deleted) live.push(record);
      } catch (error) {
        if (!(error instanceof StoredRecordError)) throw error;
        const errors = [{ path: '', message: error.message }];
        issues.push({ recordId: row.id, classId: row.classId, name: '', errors, warnings: [] });
      }
    }
    const known = new Map<string, LinkedRecord>(live.map((r) => [r.id, r]));
    const ports = portsByNetwork(schema, live);
    const facts = new Map<string, NetworkFacts>();
    for (const record of live) {
      const found = networkFacts(protocols, record, ports.get(record.id) ?? []);
      if (found !== undefined) facts.set(record.id, found);
    }
    const definitions = new Map<string, ClassDefinition>();
    for (const record of live) {
      const definition =
        definitions.get(record.classId) ??
        (await settings.effectiveDefinition(record.classId)).definition;
      definitions.set(record.classId, definition);
      const result = this.#validate(definition, record.id, recordValues(record), known, facts);
      if (result.errors.length + result.warnings.length === 0) continue;
      const { name } = recordKeys(record.data);
      issues.push({ recordId: record.id, classId: record.classId, name, ...result });
    }
    return issues;
  }

  /** Validates with `known` records as the lookup and `facts` as the Networks. */
  #validate(
    definition: ClassDefinition,
    id: string,
    data: Readonly<Record<string, unknown>>,
    known: ReadonlyMap<string, LinkedRecord>,
    facts: ReadonlyMap<string, NetworkFacts>,
  ): RecordValidation {
    const context = {
      ...recordValidationContext(this.#context.protocols, (linked) => known.get(linked)),
      networkOf: (networkId: string) => facts.get(networkId),
    };
    return validateRecord(definition, { id, data }, context);
  }

  /**
   * The stored live records a record holding `values` needs looked up: the targets of its
   * references, the Networks of its ports, and, along each reference to its own class (an Area's
   * parent), the whole chain, so a cycle is found. The record itself is never read: its new
   * values are what is checked.
   */
  async #linked(
    definition: ClassDefinition,
    id: string,
    values: Readonly<Record<string, unknown>>,
  ): Promise<Map<string, LinkedRecord>> {
    const nesting: string[] = [];
    walkFields(definition.fields, (path, field) => {
      if (field.type === 'reference' && field.target === definition.id) nesting.push(path);
    });
    const known = new Map<string, LinkedRecord>();
    const seen = new Set([id]);
    let pending = [
      ...recordLinks(definition, values)
        .filter((link) => link.kind === 'reference')
        .map((link) => link.toRecordId),
      ...recordPorts(definition, values).map((port) => port.networkId),
    ];
    while (pending.length > 0) {
      const ids = [...new Set(pending)].filter((next) => next !== '' && !seen.has(next));
      for (const next of ids) seen.add(next);
      const rows = await this.#context.db.records.bulkGet(ids);
      pending = [];
      for (const row of rows) {
        const record = row === undefined ? undefined : readableRecord(this.#context.schema, row)[0];
        if (record === undefined || record.deleted) continue;
        known.set(record.id, record);
        if (record.classId !== definition.id) continue;
        for (const path of nesting) pending.push(...idsAt(record.data, path));
      }
    }
    return known;
  }
}

/** The string IDs held at `path` in `data`. */
function idsAt(data: Readonly<Record<string, unknown>>, path: string): string[] {
  const value = valueAtPath(data, path);
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}
