/**
 * The XLSX report (Phase 4 E1): an About sheet, then the domain's report sheets, written with
 * SheetJS. SheetJS is loaded only when a report is made, so it stays out of the app's first load
 * (DECISIONS › XLSX library). Report only: never imported.
 *
 * @packageDocumentation
 */
import {
  recordKeys,
  recordValues,
  reportSheets,
  withUserAttributes,
  type ClassRegistry,
  type ExportCell,
} from '../domain/index.ts';
import type { ExportSnapshot } from '../persistence/export-snapshot.ts';
import { exportFileName, scopeOf } from './json-export.ts';

/** The MIME type of an XLSX file. */
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The name of the report's first sheet, which says what the file is. */
export const ABOUT_SHEET = 'About';

/** Who made the report, and when. */
export interface ReportDetails {
  /** ISO time. */
  readonly exportedAt: string;
  readonly exportedBy: string;
  readonly appVersion: string;
}

/** A finished report file. */
export interface XlsxReport {
  readonly fileName: string;
  readonly blob: Blob;
}

/**
 * The XLSX report of `snapshot` (read for the project, or for Area `areaId`): its records'
 * fields with custom fields included, each list on its own sheet, and an About sheet first.
 */
export async function xlsxReport(
  snapshot: ExportSnapshot,
  classes: ClassRegistry,
  details: ReportDetails,
  areaId?: string,
): Promise<XlsxReport> {
  const definitions = classes.all.map(
    (definition) => withUserAttributes(definition, snapshot.userAttributes).definition,
  );
  const scope = scopeOf(snapshot, areaId);
  const project = {
    id: snapshot.project.id,
    name: recordKeys(recordValues(snapshot.project)).name,
  };
  const live = snapshot.records.filter((record) => !record.deleted).length;
  const about: ExportCell[][] = [
    ['Project', project.name],
    ['Scope', scope.kind === 'area' ? `Area: ${scope.areaName}` : 'Whole project'],
    ['Exported at', details.exportedAt],
    ['Exported by', details.exportedBy],
    ['App version', details.appVersion],
    ['Records', live],
    ['Note', 'Report only: this file cannot be imported. Use an .atlas.zip or .atlas.json export.'],
  ];
  const sheets = reportSheets(definitions, snapshot.records, [ABOUT_SHEET]);

  const XLSX = await import('xlsx');
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(about), ABOUT_SHEET);
  for (const sheet of sheets) {
    const cells = XLSX.utils.aoa_to_sheet([
      [...sheet.columns],
      ...sheet.rows.map((row) => [...row]),
    ]);
    XLSX.utils.book_append_sheet(book, cells, sheet.name);
  }
  const bytes = XLSX.write(book, {
    type: 'array',
    bookType: 'xlsx',
    compression: true,
  }) as ArrayBuffer;
  return {
    fileName: exportFileName({ project, scope }, new Date(details.exportedAt), '.xlsx'),
    blob: new Blob([bytes], { type: XLSX_MIME }),
  };
}
