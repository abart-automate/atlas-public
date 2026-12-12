import { describe, expect, it } from 'vitest';
import { CLASSES } from '../classes/class-registry.ts';
import type { ExportCell } from '../fields/field-type-registry.ts';
import type { RecordEnvelope } from '../record-envelope.ts';
import { defineClass, type ClassDefinition } from '../schema/define-class.ts';
import { withUserAttributes } from '../schema/user-attributes.ts';
import { reportSheets, SHEET_NAME_LIMIT, type ReportSheet } from './report-sheets.ts';

const AT = '2026-12-12T10:00:00.000Z';

function stored(
  id: string,
  classId: string,
  data: Record<string, unknown>,
  overrides: Partial<RecordEnvelope> = {},
): RecordEnvelope {
  return {
    id,
    projectId: 'p1',
    classId,
    schemaVersion: 1,
    data,
    userData: {},
    createdAt: AT,
    createdBy: 'Ann',
    updatedAt: AT,
    updatedBy: 'Ben',
    deviceId: 'device-a',
    stamps: {},
    deleted: false,
    ...overrides,
  };
}

const RECORDS = [
  stored('p1', 'project', { name: 'Plant 1' }),
  stored('a1', 'area', { name: 'Line 1' }),
  stored('n1', 'network', { name: 'Plant LAN' }),
  stored('d1', 'device', {
    name: 'VFD',
    area: ['a1'],
    firmware: 'v2',
    size: { h: 72, w: 36 },
    ports: [{ id: 'p1', number: 'X1', networkId: 'n1', params: { ipAddress: '10.0.0.5' } }],
    wiring: [{ id: 'w1', terminal: '1', wireLabel: 'L1' }],
    parameters: [{ id: 'q1', nameOrNumber: 'P01', value: '50' }],
  }),
  stored(
    'd2',
    'device',
    { name: 'Gone', wiring: [{ id: 'w1', terminal: '9' }] },
    { deleted: true },
  ),
  stored('s1', 'networkSwitch', {
    name: 'SW-1',
    switchPorts: [{ id: 'sp1', number: '1', vlanId: 10, link: { recordId: 'd1', portId: 'p1' } }],
  }),
  stored('pw1', 'power', { name: 'PS-1', input: { wiring: [{ id: 'w1', terminal: 'L' }] } }),
  { ...stored('d3', 'device', { name: 'Tagged' }), userData: { torque: '12 Nm' } },
];

const effective = CLASSES.all.map(
  (definition) =>
    withUserAttributes(definition, {
      device: [{ id: 'torque', type: 'text', label: 'Torque' }],
    }).definition,
);

function sheet(sheets: readonly ReportSheet[], name: string): ReportSheet {
  const found = sheets.find((s) => s.name === name);
  if (found === undefined) throw new Error(`No sheet ${name}`);
  return found;
}

/** The rows of `found` as objects keyed by column. */
function rowsOf(found: ReportSheet): Record<string, ExportCell>[] {
  return found.rows.map((row) =>
    Object.fromEntries(found.columns.map((column, index) => [column, row[index] ?? null])),
  );
}

describe('reportSheets', () => {
  const sheets = reportSheets(effective, RECORDS);

  it('makes a sheet per class with live records, in class order, then one per list', () => {
    expect(sheets.map((s) => s.name)).toEqual([
      'Project',
      'Area',
      'Network',
      'Power',
      'Network Switch',
      'Device',
      'Wiring',
      'Switch ports',
      'Ports',
      'Parameters',
    ]);
  });

  it('flattens fields into prefixed columns, leaves out hidden fields and deleted records', () => {
    const device = sheet(sheets, 'Device');
    expect(device.columns.slice(0, 2)).toEqual(['id', 'area']);
    expect(device.columns).toEqual(expect.arrayContaining(['size.h', 'size.w', 'userData.torque']));
    expect(device.columns).not.toContain('firmware');
    expect(device.columns.slice(-4)).toEqual(['createdAt', 'createdBy', 'updatedAt', 'updatedBy']);
    const rows = rowsOf(device);
    expect(rows.map((row) => row['id'])).toEqual(['d1', 'd3']);
    expect(rows[0]).toMatchObject({
      area: 'Line 1',
      name: 'VFD',
      'size.h': 72,
      'size.d': null,
      ports: 1,
      wiring: 1,
      updatedBy: 'Ben',
    });
    expect(rows[1]).toMatchObject({ 'userData.torque': '12 Nm', area: null });
  });

  it('puts list items on their own sheets, with their record and field', () => {
    expect(rowsOf(sheet(sheets, 'Wiring'))).toEqual([
      {
        class: 'Power',
        recordId: 'pw1',
        record: 'PS-1',
        field: 'input.wiring',
        terminal: 'L',
        wireLabel: null,
        note: null,
      },
      {
        class: 'Device',
        recordId: 'd1',
        record: 'VFD',
        field: 'wiring',
        terminal: '1',
        wireLabel: 'L1',
        note: null,
      },
    ]);
    expect(rowsOf(sheet(sheets, 'Ports'))).toEqual([
      {
        class: 'Device',
        recordId: 'd1',
        record: 'VFD',
        field: 'ports',
        number: 'X1',
        network: 'Plant LAN',
        'params.ipAddress': '10.0.0.5',
      },
    ]);
    expect(rowsOf(sheet(sheets, 'Switch ports'))[0]).toMatchObject({
      record: 'SW-1',
      'link.record': 'VFD',
      'link.port': 'X1',
    });
  });

  it('gives sheets names XLSX accepts, each once', () => {
    const named = (id: string, label: string): ClassDefinition =>
      defineClass({
        id,
        label,
        version: 1,
        parts: [{ id: 'name', type: 'text', label: 'Name', required: false, hidden: false }],
      });
    const classes = [
      named('a', 'Pumps / Valves [old]'),
      named('b', 'pumps   valves  old'),
      named('c', 'A very long class label that will not fit'),
      named('d', 'A very long class label that will not fit either'),
      named('e', '???'),
    ];
    const records = classes.map((definition) => stored(definition.id, definition.id, {}));
    const names = reportSheets(classes, records).map((s) => s.name);
    expect(names).toEqual([
      'Pumps   Valves  old',
      'pumps   valves  old 2',
      'A very long class label that wi',
      'A very long class label that 2',
      'Sheet',
    ]);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(SHEET_NAME_LIMIT);
  });

  it('keeps clear of names the caller reserves', () => {
    const names = reportSheets(effective, RECORDS.slice(0, 2), ['project']).map((s) => s.name);
    expect(names).toEqual(['Project 2', 'Area']);
  });

  it('makes no sheets for no records', () => {
    expect(reportSheets(effective, [])).toEqual([]);
  });
});
