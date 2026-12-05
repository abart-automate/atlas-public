/**
 * Runs Vitest (`npm test`) from the working directory spelled with an upper-case drive letter, so
 * a shell started in `c:\…` cannot make every suite fail (see `drive-letter.ts`). Arguments are
 * passed through; elsewhere than Windows nothing changes.
 *
 * @packageDocumentation
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { upperDriveLetter } from './drive-letter.ts';

const cwd = upperDriveLetter(process.cwd());
const vitest = join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
const result = spawnSync(process.execPath, [vitest, ...process.argv.slice(2)], {
  cwd,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
