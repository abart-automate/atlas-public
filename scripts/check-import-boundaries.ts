/**
 * Proves the layer import rules in eslint.config.js work. Lints the deliberately rule-breaking
 * fixtures in src/<layer>/__fixtures__/ (ignored by the normal lint run) and fails unless the
 * boundary rules report errors on exactly the lines marked `// boundary: forbidden`.
 *
 * @packageDocumentation
 */
import { readFile } from 'node:fs/promises';
import { ESLint } from 'eslint';

const LAYERS = ['domain', 'persistence', 'io', 'pwa', 'ui'] as const;
const BOUNDARY_RULES = new Set(['no-restricted-imports', 'no-restricted-globals']);

/** Returns the 1-based line numbers carrying the given boundary marker. */
function markedLines(source: string, marker: 'forbidden' | 'allowed'): number[] {
  return source
    .split(/\r?\n/)
    .flatMap((line, index) => (line.includes(`// boundary: ${marker}`) ? [index + 1] : []));
}

const eslint = new ESLint({ ignore: false });
const failures: string[] = [];

for (const layer of LAYERS) {
  const file = `src/${layer}/__fixtures__/import-boundaries.ts`;
  const source = await readFile(file, 'utf8');
  const expected = markedLines(source, 'forbidden');
  const [result] = await eslint.lintFiles([file]);
  if (result === undefined) {
    failures.push(`${file}: ESLint returned no result`);
    continue;
  }
  const fatal = result.messages.filter((m) => m.fatal === true);
  if (fatal.length > 0) {
    failures.push(`${file}: ESLint could not parse it: ${fatal.map((m) => m.message).join('; ')}`);
    continue;
  }
  const actual = [
    ...new Set(
      result.messages
        .filter((m) => m.ruleId !== null && BOUNDARY_RULES.has(m.ruleId))
        .map((m) => m.line),
    ),
  ];
  const missing = expected.filter((line) => !actual.includes(line));
  const unexpected = actual.filter((line) => !expected.includes(line));
  if (missing.length > 0)
    failures.push(`${file}: no boundary error on line(s) ${missing.join(', ')}`);
  if (unexpected.length > 0) {
    failures.push(`${file}: unexpected boundary error on line(s) ${unexpected.join(', ')}`);
  }
  if (expected.length === 0 && markedLines(source, 'allowed').length === 0) {
    failures.push(`${file}: has no boundary markers, so it proves nothing`);
  }
}

if (failures.length > 0) {
  console.error(`Import boundary check failed:\n  ${failures.join('\n  ')}`);
  process.exitCode = 1;
} else {
  console.log(`Import boundary check passed for ${String(LAYERS.length)} layers.`);
}
