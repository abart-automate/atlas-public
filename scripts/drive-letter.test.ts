import { describe, expect, it } from 'vitest';
import { hasLowerDriveLetter, upperDriveLetter } from './drive-letter.ts';

describe('drive letter', () => {
  it('upper-cases a lower-case Windows drive letter only', () => {
    expect(upperDriveLetter('c:\\Repos\\app')).toBe('C:\\Repos\\app');
    expect(upperDriveLetter('C:\\Repos\\app')).toBe('C:\\Repos\\app');
    expect(upperDriveLetter('/home/dev/app')).toBe('/home/dev/app');
    expect(upperDriveLetter('')).toBe('');
  });

  it('spots a lower-case drive letter', () => {
    expect(hasLowerDriveLetter('d:/work')).toBe(true);
    expect(hasLowerDriveLetter('D:/work')).toBe(false);
    expect(hasLowerDriveLetter('/c/Repos')).toBe(false);
  });
});
