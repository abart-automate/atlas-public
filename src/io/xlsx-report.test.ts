import { describe, expect, it } from 'vitest';
import { read, utils } from 'xlsx';
import { CLASSES } from '../domain/index.ts';
import { sampleRecord, sampleSnapshot, SAMPLE_DETAILS } from './__fixtures__/sample-export.ts';
import { ABOUT_SHEET, XLSX_MIME, xlsxReport } from './xlsx-report.ts';

/** The report's workbook, read back. */
async function workbookOf(blob: Blob) {
  return read(new Uint8Array(await blob.arrayBuffer()), { type: 'array' });
}

describe('xlsxReport', () => {
  it('writes an About sheet, then a sheet per class, custom fields included', async () => {
    const snapshot = sampleSnapshot();
    const device = {
      ...sampleRecord('d1', 'device', { name: 'VFD' }),
      userData: { torque: '12 Nm' },
    };
    const report = await xlsxReport(
      { ...snapshot, records: [snapshot.project, device] },
      CLASSES,
      SAMPLE_DETAILS,
    );
    expect(report.blob.type).toBe(XLSX_MIME);
    expect(report.fileName).toMatch(/^Plant-\d{8}-\d{4}\.xlsx$/);

    const book = await workbookOf(report.blob);
    expect(book.SheetNames).toEqual([ABOUT_SHEET, 'Project', 'Device']);
    const about = utils.sheet_to_json<[string, unknown]>(book.Sheets[ABOUT_SHEET] ?? {}, {
      header: 1,
    });
    expect(about).toEqual(
      expect.arrayContaining([
        ['Project', 'Plant'],
        ['Scope', 'Whole project'],
        ['Exported by', 'Ann'],
        ['Records', 2],
      ]),
    );
    const devices = utils.sheet_to_json<Record<string, unknown>>(book.Sheets['Device'] ?? {});
    expect(devices).toEqual([
      expect.objectContaining({ id: 'd1', name: 'VFD', 'userData.torque': '12 Nm' }),
    ]);
  });

  it('names an Area report after the Area', async () => {
    const snapshot = sampleSnapshot();
    const area = sampleRecord('a1', 'area', { name: 'North Line' });
    const report = await xlsxReport(
      { ...snapshot, records: [...snapshot.records, area] },
      CLASSES,
      SAMPLE_DETAILS,
      'a1',
    );
    expect(report.fileName).toMatch(/^Plant-North-Line-\d{8}-\d{4}\.xlsx$/);
    const book = await workbookOf(report.blob);
    const about = utils.sheet_to_json<[string, unknown]>(book.Sheets[ABOUT_SHEET] ?? {}, {
      header: 1,
    });
    expect(about).toContainEqual(['Scope', 'Area: North Line']);
  });
});
