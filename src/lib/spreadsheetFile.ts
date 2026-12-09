/**
 * Reads an Excel reservations list (Booking.com offers its download as .xls)
 * into the same header + text-row shape the CSV import uses, so both kinds of
 * file go through one mapping and checking step.
 *
 * Dates become yyyy-mm-dd, which the import reads without guessing the order
 * of day and month. The library is loaded only when an Excel file is chosen.
 */

export type SpreadsheetRows = { headers: string[]; records: Record<string, string>[] };

export const isSpreadsheetFile = (fileName: string): boolean => /\.xlsx?$/i.test(fileName);

const pad = (n: number) => String(n).padStart(2, '0');

export async function readSpreadsheet(data: ArrayBuffer): Promise<SpreadsheetRows> {
  const XLSX = await import('xlsx');
  const book = XLSX.read(data, { type: 'array', cellNF: true, cellDates: false });
  const sheet = book.SheetNames.length ? book.Sheets[book.SheetNames[0]] : undefined;
  if (!sheet?.['!ref']) return { headers: [], records: [] };

  const text = (cell: { t?: string; v?: unknown; w?: string; z?: unknown } | undefined): string => {
    if (!cell || cell.v === undefined || cell.v === null) return '';
    if (cell.t === 'n' && typeof cell.v === 'number') {
      if (typeof cell.z === 'string' && XLSX.SSF.is_date(cell.z)) {
        const date = XLSX.SSF.parse_date_code(cell.v);
        if (date) return `${date.y}-${pad(date.m)}-${pad(date.d)}`;
      }
      // Whole numbers (booking and phone numbers) as plain digits, never 4.01e+9.
      return Number.isInteger(cell.v) ? cell.v.toFixed(0) : String(cell.v);
    }
    if (cell.t === 'd' && cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
    return String(cell.w ?? cell.v).trim();
  };

  const range = XLSX.utils.decode_range(sheet['!ref']);
  const rows: string[][] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row: string[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) row.push(text(sheet[XLSX.utils.encode_cell({ r, c })]));
    if (row.some(value => value !== '')) rows.push(row);
  }
  if (rows.length === 0) return { headers: [], records: [] };

  const [first, ...rest] = rows;
  // Columns without a heading can't be matched to anything, so they're left out.
  const columns = first.map((header, index) => ({ header: header.trim(), index })).filter(column => column.header);
  return {
    headers: columns.map(column => column.header),
    records: rest.map(row => Object.fromEntries(columns.map(column => [column.header, row[column.index] ?? '']))),
  };
}
