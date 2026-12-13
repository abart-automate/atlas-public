// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { projectSummary } from './projects-page.tsx';

describe('projectSummary', () => {
  it('counts the records and gives the completion, or says there are none', () => {
    expect(projectSummary({ counts: {}, completion: { done: 0, total: 0 } })).toBe(
      'No records yet',
    );
    expect(projectSummary({ counts: { device: 1 }, completion: { done: 1, total: 3 } })).toBe(
      '1 record · 33% complete',
    );
    expect(
      projectSummary({ counts: { device: 10, panel: 2 }, completion: { done: 6, total: 6 } }),
    ).toBe('12 records · 100% complete');
  });
});
