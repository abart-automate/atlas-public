/**
 * `npm run catalogue -- <output path>`: writes the class catalogue (Markdown) generated from the
 * shipped class definitions and protocol registry.
 *
 * @packageDocumentation
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { renderCatalogue } from '../src/domain/catalogue/render-catalogue.ts';
import { CLASSES } from '../src/domain/classes/class-registry.ts';
import { PROTOCOLS } from '../src/domain/protocols/protocols.ts';

const [output] = process.argv.slice(2);
if (output === undefined) {
  console.error('Usage: npm run catalogue -- <output path>');
  process.exitCode = 1;
} else {
  const path = resolve(output);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, renderCatalogue(CLASSES.all, PROTOCOLS.all));
  console.log(`Catalogue written to ${path}`);
}
