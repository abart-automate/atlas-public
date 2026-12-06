import { describe, expect, it } from 'vitest';
import { CLASSES, findField, MIGRATIONS } from '../domain/index.ts';
import { testDatabase } from './__fixtures__/test-database.ts';
import type { AtlasDatabase } from './database.ts';
import { SETTING_KEYS, SettingsRepository } from './settings-repository.ts';

const assetTag = { id: 'assetTag', type: 'text', label: 'Asset tag' } as const;

function settingsOn(db: AtlasDatabase = testDatabase()): SettingsRepository {
  return new SettingsRepository(db, { classes: CLASSES, migrations: MIGRATIONS });
}

describe('required overrides', () => {
  it('sets, reads and resets an override, keyed classId.fieldPath', async () => {
    const settings = settingsOn();
    await settings.setOverride('device', 'notes', { required: true });
    await settings.setOverride('panel', 'location', { required: true });
    expect(await settings.overrides()).toEqual({
      'device.notes': { required: true },
      'panel.location': { required: true },
    });
    await settings.resetOverride('device', 'notes');
    expect(await settings.overrides()).toEqual({ 'panel.location': { required: true } });
  });

  it('refuses an override of no field, or a malformed one', async () => {
    const settings = settingsOn();
    await expect(settings.setOverride('device', 'nothing', { required: true })).rejects.toThrow(
      '"nothing" is not a field of device',
    );
    await expect(settings.setOverride('device', 'notes', { minCount: -1 })).rejects.toThrow();
    await expect(settings.setOverride('robot', 'name', { required: true })).rejects.toThrow(
      'Unknown class "robot"',
    );
  });

  it('reads a damaged stored value as no overrides', async () => {
    const db = testDatabase();
    await db.settings.put({ key: SETTING_KEYS.requiredOverrides, value: 'oops' });
    expect(await settingsOn(db).overrides()).toEqual({});
  });
});

describe('list columns, collapsed sections and theme', () => {
  it('keeps list columns per class, as field paths of the class', async () => {
    const settings = settingsOn();
    expect(await settings.listColumns('device')).toEqual([]);
    await settings.setListColumns('device', ['manufacturer', 'partNumber']);
    await settings.setListColumns('panel', ['nameplate.voltage']);
    expect(await settings.listColumns('device')).toEqual(['manufacturer', 'partNumber']);
    expect(await settings.listColumns('panel')).toEqual(['nameplate.voltage']);
    await expect(settings.setListColumns('device', ['name', 'bogus'])).rejects.toThrow(
      'Not fields of device: bogus',
    );
  });

  it('keeps collapsed sections per class, ignoring a damaged entry', async () => {
    const db = testDatabase();
    await db.settings.put({ key: SETTING_KEYS.collapsedSections, value: { panel: [1, 2] } });
    const settings = settingsOn(db);
    expect(await settings.collapsedSections('panel')).toEqual([]);
    await settings.setCollapsedSections('device', ['wiring']);
    expect(await settings.collapsedSections('device')).toEqual(['wiring']);
  });

  it('defaults the theme to system, and refuses an unknown one', async () => {
    const settings = settingsOn();
    expect(await settings.theme()).toBe('system');
    await settings.setTheme('dark');
    expect(await settings.theme()).toBe('dark');
    await expect(settings.setTheme('neon' as never)).rejects.toThrow('Unknown theme "neon"');
  });
});

describe('user attributes', () => {
  it('adds and changes an attribute, which joins the effective definition', async () => {
    const settings = settingsOn();
    await settings.saveUserAttribute('device', assetTag);
    await settings.saveUserAttribute('device', { ...assetTag, label: 'Asset no.' });
    expect(await settings.userAttributes()).toEqual({
      device: [{ ...assetTag, label: 'Asset no.' }],
    });
    const { definition, problems } = await settings.effectiveDefinition('device');
    expect(problems).toEqual([]);
    expect(findField(definition.fields, 'userData.assetTag')?.label).toBe('Asset no.');
  });

  it('can be made required through an override', async () => {
    const settings = settingsOn();
    await settings.saveUserAttribute('device', assetTag);
    await settings.setOverride('device', 'userData.assetTag', { required: true });
    const { definition } = await settings.effectiveDefinition('device');
    expect(findField(definition.fields, 'userData.assetTag')?.required).toBe(true);
  });

  it('retires an attribute: hidden, kept, and its ID never reused', async () => {
    const settings = settingsOn();
    await settings.saveUserAttribute('device', assetTag);
    await settings.retireUserAttribute('device', 'assetTag');
    expect(await settings.userAttributes()).toEqual({ device: [{ ...assetTag, retired: true }] });
    const { definition } = await settings.effectiveDefinition('device');
    expect(findField(definition.fields, 'userData.assetTag')?.hidden).toBe(true);
    await expect(settings.saveUserAttribute('device', assetTag)).rejects.toThrow(
      'Attribute "assetTag" was retired',
    );
    await expect(settings.retireUserAttribute('device', 'nope')).rejects.toThrow(
      'No attribute "nope" on device',
    );
  });

  it('refuses a type change, an unsound attribute, or a malformed one', async () => {
    const settings = settingsOn();
    await settings.saveUserAttribute('device', assetTag);
    await expect(
      settings.saveUserAttribute('device', { ...assetTag, type: 'longText' }),
    ).rejects.toThrow('cannot change type');
    await expect(
      settings.saveUserAttribute('device', { id: 'Bad Id', type: 'text', label: 'X' }),
    ).rejects.toThrow('Attribute not saved');
    await expect(settings.saveUserAttribute('device', { id: 'x' } as never)).rejects.toThrow();
  });

  it('keeps a malformed stored entry rather than dropping it on save', async () => {
    const db = testDatabase();
    await db.userAttributes.put({ classId: 'device', attributes: [{ broken: true }] });
    const settings = settingsOn(db);
    await settings.saveUserAttribute('device', assetTag);
    expect((await db.userAttributes.get('device'))?.attributes).toEqual([
      { broken: true },
      assetTag,
    ]);
    expect((await settings.effectiveDefinition('device')).problems).toEqual([
      'device.userData: attribute 1 is not a valid attribute',
    ]);
  });
});
