import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { isSpreadsheetFile, readSpreadsheet } from './spreadsheetFile';

const workbook = (rows: unknown[][], bookType: XLSX.BookType = 'xlsx'): ArrayBuffer => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Reservations');
  return XLSX.write(book, { type: 'array', bookType }) as ArrayBuffer;
};

const booking = [
  ['Book number', 'Guest name(s)', 'Check-in', 'Check-out', 'Phone number', 'Status'],
  [4012345678, 'Anna Berg', new Date(2026, 11, 14), new Date(2026, 11, 17), 46701234567, 'ok'],
  [4012345679, 'Lars Ek', new Date(2027, 0, 2), new Date(2027, 0, 5), '', 'cancelled_by_guest'],
];

describe('readSpreadsheet', () => {
  it('reads the header row and each booking as text', async () => {
    const sheet = await readSpreadsheet(workbook(booking));
    expect(sheet.headers).toEqual(['Book number', 'Guest name(s)', 'Check-in', 'Check-out', 'Phone number', 'Status']);
    expect(sheet.records).toEqual([
      { 'Book number': '4012345678', 'Guest name(s)': 'Anna Berg', 'Check-in': '2026-12-14', 'Check-out': '2026-12-17', 'Phone number': '46701234567', Status: 'ok' },
      { 'Book number': '4012345679', 'Guest name(s)': 'Lars Ek', 'Check-in': '2027-01-02', 'Check-out': '2027-01-05', 'Phone number': '', Status: 'cancelled_by_guest' },
    ]);
  });

  it('reads the older .xls format Booking.com offers', async () => {
    const sheet = await readSpreadsheet(workbook(booking, 'biff8'));
    expect(sheet.records[0]['Check-out']).toBe('2026-12-17');
    expect(sheet.records[0]['Guest name(s)']).toBe('Anna Berg');
  });

  it('skips blank rows above the headers and between bookings', async () => {
    const sheet = await readSpreadsheet(workbook([[], ['Name', 'Checkout'], [], ['Anna', '2026-12-17'], ['', '']]));
    expect(sheet.headers).toEqual(['Name', 'Checkout']);
    expect(sheet.records).toEqual([{ Name: 'Anna', Checkout: '2026-12-17' }]);
  });

  it('returns nothing for an empty sheet', async () => {
    expect(await readSpreadsheet(workbook([]))).toEqual({ headers: [], records: [] });
  });
});

describe('isSpreadsheetFile', () => {
  it('recognises Excel files by name', () => {
    expect(isSpreadsheetFile('Reservations.XLS')).toBe(true);
    expect(isSpreadsheetFile('bookings.xlsx')).toBe(true);
    expect(isSpreadsheetFile('bookings.csv')).toBe(false);
  });
});
