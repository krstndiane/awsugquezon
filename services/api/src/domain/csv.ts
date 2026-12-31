import { memberCsvColumns, type Member } from '@cloud-quezon/contract';

/** Spreadsheets run cells that start with these characters as formulas. */
export function csvCell(value: string | boolean | null) {
  const text = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** UTF-8 with a byte order mark, so Excel shows ñ. */
export function membersCsv(members: Member[]) {
  const rows = members.map((member) => memberCsvColumns.map((column) => csvCell(member[column])));
  return `\uFEFF${[memberCsvColumns, ...rows].map((row) => `${row.join(',')}\r\n`).join('')}`;
}
