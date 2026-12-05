/**
 * The class registry: every class with lookup by ID, checked as a whole so links between classes
 * (reference targets, child classes, `dependsOn`) cannot point at nothing.
 *
 * @packageDocumentation
 */
import type { FieldType } from '../fields/field-definition.ts';
import type { ClassDefinition } from './define-class.ts';
import { findField, walkFields } from './field-tree.ts';

/** A checked set of classes with lookup by ID. */
export interface ClassRegistry {
  /** Every class, in display order. */
  readonly all: readonly ClassDefinition[];
  /** The class with this ID, or `undefined`. */
  readonly get: (id: string) => ClassDefinition | undefined;
}

/** Thrown when a class list is unsound; lists every problem found. */
export class ClassRegistryError extends Error {
  /** Every problem found. */
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Class registry is not sound:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    this.name = 'ClassRegistryError';
    this.problems = problems;
  }
}

/** Every problem with links between `classes`, each prefixed with `classId.fieldPath`. */
export function classRegistryProblems(classes: readonly ClassDefinition[]): string[] {
  const problems: string[] = [];
  const byId = new Map<string, ClassDefinition>();
  for (const definition of classes) {
    if (byId.has(definition.id)) problems.push(`${definition.id}: duplicate class`);
    byId.set(definition.id, definition);
  }
  const ids = new Set(byId.keys());
  for (const definition of classes) {
    walkFields(definition.fields, (path, field) => {
      const report = (message: string) => problems.push(`${definition.id}.${path}: ${message}`);
      if (field.type === 'reference') {
        if (!ids.has(field.target)) report(`target class "${field.target}" does not exist`);
        if (field.dependsOn !== undefined) {
          const filter = findField(definition.fields, field.dependsOn);
          if (filter?.type !== 'reference') {
            report(`depends on "${field.dependsOn}", which is not a reference in this class`);
          } else if (byId.has(field.target)) {
            // The filter compares this record's value with the linked record's value at the same
            // path, so the target class must hold the same link there.
            const theirs = findField(byId.get(field.target)?.fields ?? [], field.dependsOn);
            if (theirs?.type !== 'reference' || theirs.target !== filter.target) {
              report(
                `depends on "${field.dependsOn}", but class "${field.target}" has no ` +
                  `"${field.dependsOn}" link to "${filter.target}"`,
              );
            }
          }
        }
      }
      if (field.type === 'children' && !ids.has(field.childClass)) {
        report(`child class "${field.childClass}" does not exist`);
      }
    });
  }
  return problems;
}

/** Builds a registry from `classes`. Throws a {@link ClassRegistryError} if any link is unsound. */
export function createClassRegistry(classes: readonly ClassDefinition[]): ClassRegistry {
  const problems = classRegistryProblems(classes);
  if (problems.length > 0) throw new ClassRegistryError(problems);
  const byId = new Map(classes.map((definition) => [definition.id, definition]));
  return { all: classes, get: (id) => byId.get(id) };
}

/** A class's shape for the permanent-ID guard: its version and each field path's type. */
export interface ClassShape {
  readonly version: number;
  readonly fields: Readonly<Record<string, FieldType>>;
}

/** The shape of every class, keyed by class ID, for the committed field-ID snapshot. */
export function classShapes(classes: readonly ClassDefinition[]): Record<string, ClassShape> {
  return Object.fromEntries(
    classes.map((definition) => {
      const fields: Record<string, FieldType> = {};
      walkFields(definition.fields, (path, field) => {
        fields[path] = field.type;
      });
      return [definition.id, { version: definition.version, fields }];
    }),
  );
}

/**
 * How `current` breaks the permanent-ID promise made by `shipped`: a class or field path that
 * disappeared, or a path whose type changed. New classes and paths are not breaks.
 */
export function shapeBreaks(
  shipped: Readonly<Record<string, ClassShape>>,
  current: Readonly<Record<string, ClassShape>>,
): string[] {
  const breaks: string[] = [];
  for (const [classId, shape] of Object.entries(shipped)) {
    const now = current[classId];
    if (now === undefined) {
      breaks.push(`class "${classId}" was removed`);
      continue;
    }
    for (const [path, type] of Object.entries(shape.fields)) {
      const nowType = now.fields[path];
      if (nowType === undefined) breaks.push(`${classId}.${path} was removed`);
      else if (nowType !== type)
        breaks.push(`${classId}.${path} changed type ${type} → ${nowType}`);
    }
  }
  return breaks;
}
