import { describe, expect, it } from 'vitest';
import { parseSpikeRoute, spikeHref } from './spike-route.ts';

describe('parseSpikeRoute', () => {
  it.each(['', '#', '#/', '#/hierarchy', '#/spikes', '#spike/x'])('ignores %j', (hash) => {
    expect(parseSpikeRoute(hash)).toBeUndefined();
  });

  it.each(['#/spike', '#/spike/', '#/spike//'])('reads %j as the spike list', (hash) => {
    expect(parseSpikeRoute(hash)).toBe('');
  });

  it.each(['#/spike/camera-resolution', '#/spike/camera-resolution/'])('reads %j', (hash) => {
    expect(parseSpikeRoute(hash)).toBe('camera-resolution');
  });

  it('round-trips with spikeHref', () => {
    expect(parseSpikeRoute(spikeHref('media-import'))).toBe('media-import');
    expect(parseSpikeRoute(spikeHref())).toBe('');
  });
});
