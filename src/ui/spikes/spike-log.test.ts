import { describe, expect, it } from 'vitest';
import { SpikeLog, type LogStorage } from './spike-log.ts';

function memoryStorage(): LogStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: (key) => items.delete(key),
  };
}

describe('SpikeLog', () => {
  it('keeps rows across pages, and forgets them on clear', () => {
    const storage = memoryStorage();
    new SpikeLog('large-export', storage).saveRows([
      { action: 'generate', mb: 100, ok: true, note: null },
    ]);
    const reopened = new SpikeLog('large-export', storage);
    expect(reopened.rows()).toEqual([{ action: 'generate', mb: 100, ok: true, note: null }]);
    reopened.clear();
    expect(reopened.rows()).toEqual([]);
    expect(storage.items.size).toBe(0);
  });

  it('ignores saved rows it cannot read', () => {
    const storage = memoryStorage();
    const log = new SpikeLog('x', storage);
    storage.setItem('controls-atlas-spike-x-rows', '{nope');
    expect(log.rows()).toEqual([]);
    storage.setItem('controls-atlas-spike-x-rows', '{"a":1}');
    expect(log.rows()).toEqual([]);
    storage.setItem('controls-atlas-spike-x-rows', '[{"a":1},{"b":[1]},3]');
    expect(log.rows()).toEqual([{ a: 1 }]);
  });

  it('reports the step a run died on, once', () => {
    const storage = memoryStorage();
    const log = new SpikeLog('x', storage);
    log.step('Part 2: file 30 of 103', new Date('2026-12-12T20:00:00.000Z'));
    expect(log.takeUnfinished()).toEqual({
      step: 'Part 2: file 30 of 103',
      at: '2026-12-12T20:00:00.000Z',
    });
    expect(log.takeUnfinished()).toBeUndefined();
    log.step('Writing');
    log.step(undefined);
    expect(log.takeUnfinished()).toBeUndefined();
    storage.setItem('controls-atlas-spike-x-step', 'garbled');
    expect(log.takeUnfinished()).toEqual({ step: 'unknown', at: '' });
    storage.setItem('controls-atlas-spike-x-step', '{"step":3}');
    expect(log.takeUnfinished()).toEqual({ step: 'unknown', at: '' });
  });
});
