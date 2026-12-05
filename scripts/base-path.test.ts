import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BASE_PATH, resolveBasePath } from './base-path.ts';

describe('resolveBasePath', () => {
  it.each([undefined, '', '   ', '/', '//'])('uses the default for %j', (raw) => {
    expect(resolveBasePath(raw)).toBe(DEFAULT_BASE_PATH);
  });

  it.each([
    ['atlas-public', '/atlas-public/'],
    ['/atlas-public', '/atlas-public/'],
    ['atlas-public/', '/atlas-public/'],
    ['/atlas-public/', '/atlas-public/'],
    [' /tools//atlas/ ', '/tools/atlas/'],
  ])('normalises %j to %j', (raw, expected) => {
    expect(resolveBasePath(raw)).toBe(expected);
  });

  it.each([
    'https://example.com/atlas/',
    '//cdn.example.com/atlas/',
    '/atlas/?x=1',
    '/atlas/#top',
    '/a/../b/',
    '\\atlas\\',
  ])('rejects %j', (raw) => {
    expect(() => resolveBasePath(raw)).toThrow(/VITE_BASE/);
  });

  it('always returns a path that starts and ends with a single slash', () => {
    const segment = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
    fc.assert(
      fc.property(
        fc.array(segment, { maxLength: 4 }),
        fc.boolean(),
        fc.boolean(),
        (parts, lead, trail) => {
          const raw = `${lead ? '/' : ''}${parts.join('/')}${trail ? '/' : ''}`;
          const result = resolveBasePath(raw);
          expect(result.startsWith('/')).toBe(true);
          expect(result.endsWith('/')).toBe(true);
          expect(result).not.toContain('//');
          expect(result).toBe(parts.length === 0 ? '/' : `/${parts.join('/')}/`);
        },
      ),
    );
  });
});
