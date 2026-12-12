import { describe, expect, it } from 'vitest';
import { PartDelivery, type DeliveryPart } from './part-delivery.ts';
import type { ShareResult } from './share-file.ts';

const parts: DeliveryPart[] = [2, 1, 3].map((number) => ({
  number,
  fileName: `Plant-part-0${String(number)}-of-03.atlas.zip`,
  blob: new Blob([`part ${String(number)}`]),
}));

describe('PartDelivery', () => {
  it('sends parts in order, one per call, and says how far it got', async () => {
    const shared: string[] = [];
    const delivery = new PartDelivery(parts, (file) => {
      shared.push(`${file.name} ${file.type} ${String(file.size)}`);
      return Promise.resolve('shared');
    });
    expect(delivery.status()).toMatchObject({ next: 1, label: 'Part 1 of 3', done: false });
    expect(await delivery.send()).toBe('shared');
    expect(await delivery.send()).toBe('shared');
    expect(delivery.status().label).toBe('Part 3 of 3');
    await delivery.send();
    expect(shared).toEqual([
      'Plant-part-01-of-03.atlas.zip application/zip 6',
      'Plant-part-02-of-03.atlas.zip application/zip 6',
      'Plant-part-03-of-03.atlas.zip application/zip 6',
    ]);
    expect(delivery.status()).toMatchObject({ label: 'All 3 parts sent', done: true });
    expect(delivery.status().next).toBeUndefined();
  });

  it('keeps a cancelled or failed part next, to send again', async () => {
    const answers: (ShareResult | Error)[] = ['cancelled', new Error('no'), 'downloaded'];
    const delivery = new PartDelivery(parts, () => {
      const answer = answers.shift();
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer ?? 'shared');
    });
    expect(await delivery.send()).toBe('cancelled');
    expect(delivery.status().next).toBe(1);
    expect(await delivery.send()).toBe('failed');
    expect(delivery.status().parts[0]?.state).toBe('failed');
    expect(await delivery.send(1)).toBe('downloaded');
    expect(delivery.status().next).toBe(2);
  });

  it('shares straight from the call, and refuses a second part while one is out', async () => {
    let finish: (result: ShareResult) => void = () => undefined;
    let calls = 0;
    const delivery = new PartDelivery(parts, () => {
      calls += 1;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const first = delivery.send();
    expect(calls).toBe(1);
    expect(delivery.status().parts[0]?.state).toBe('sending');
    await expect(delivery.send(2)).rejects.toThrow('Another part is being sent');
    finish('shared');
    expect(await first).toBe('shared');
    await expect(delivery.send(9)).rejects.toThrow('No part 9');
    for (let left = 0; left < 2; left += 1) {
      const sending = delivery.send();
      finish('shared');
      await sending;
    }
    await expect(delivery.send()).rejects.toThrow('All parts are sent');
  });
});
