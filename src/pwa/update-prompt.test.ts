import { describe, expect, it, vi } from 'vitest';
import { createUpdatePrompt } from './update-prompt.ts';

/** An apply function that records calls and resolves at once. */
function fakeApply() {
  return vi.fn(() => Promise.resolve());
}

describe('update prompt', () => {
  it('is hidden until an update is ready', () => {
    const prompt = createUpdatePrompt();
    expect(prompt.isVisible()).toBe(false);
    prompt.updateReady(fakeApply());
    expect(prompt.isVisible()).toBe(true);
  });

  it('defers while editing and appears when editing stops', () => {
    const prompt = createUpdatePrompt();
    prompt.setEditing(true);
    prompt.updateReady(fakeApply());
    expect(prompt.isVisible()).toBe(false);
    prompt.setEditing(false);
    expect(prompt.isVisible()).toBe(true);
  });

  it('hides when an edit starts while it is showing', () => {
    const prompt = createUpdatePrompt();
    prompt.updateReady(fakeApply());
    prompt.setEditing(true);
    expect(prompt.isVisible()).toBe(false);
  });

  it('does not apply the update while editing', async () => {
    const prompt = createUpdatePrompt();
    const apply = fakeApply();
    prompt.updateReady(apply);
    prompt.setEditing(true);
    await prompt.accept();
    expect(apply).not.toHaveBeenCalled();
  });

  it('applies the update on accept', async () => {
    const prompt = createUpdatePrompt();
    const apply = fakeApply();
    prompt.updateReady(apply);
    await prompt.accept();
    expect(apply).toHaveBeenCalledOnce();
  });

  it('does nothing on accept when no update is ready', async () => {
    const prompt = createUpdatePrompt();
    await expect(prompt.accept()).resolves.toBeUndefined();
  });

  it('stays dismissed until the next update', async () => {
    const prompt = createUpdatePrompt();
    const first = fakeApply();
    prompt.updateReady(first);
    prompt.dismiss();
    prompt.setEditing(true);
    prompt.setEditing(false);
    expect(prompt.isVisible()).toBe(false);
    await prompt.accept();
    expect(first).not.toHaveBeenCalled();

    const second = fakeApply();
    prompt.updateReady(second);
    expect(prompt.isVisible()).toBe(true);
    await prompt.accept();
    expect(second).toHaveBeenCalledOnce();
  });

  it('notifies subscribers only when visibility changes', () => {
    const prompt = createUpdatePrompt();
    const listener = vi.fn();
    const unsubscribe = prompt.subscribe(listener);

    prompt.setEditing(true); // hidden → hidden
    prompt.updateReady(fakeApply()); // deferred: still hidden
    expect(listener).not.toHaveBeenCalled();
    prompt.setEditing(false); // shown
    expect(listener).toHaveBeenCalledTimes(1);
    prompt.updateReady(fakeApply()); // shown → shown
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    prompt.dismiss();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
