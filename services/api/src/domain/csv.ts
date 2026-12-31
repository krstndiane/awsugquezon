import { memberCsvColumns, type Member } from '@cloud-quezon/contract';

/**
 * Spreadsheets run cells that start with these characters as formulas. Some also convert
 * full-width forms such as "＝" and skip invisible characters in front, so both are checked for.
 */
const startsFormula = (text: string) =>
  /^[\t\r\n]|^[\s\p{Cc}\p{Cf}]*[=+\-\u2212@]/u.test(text.normalize('NFKC'));

export function csvCell(value: string | boolean | null) {
  const text = String(value ?? '');
  const safe = startsFormula(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** UTF-8 with a byte order mark, so Excel shows ñ. */
export function membersCsv(members: Member[]) {
  const rows = members.map((member) => memberCsvColumns.map((column) => csvCell(member[column])));
  return `\uFEFF${[memberCsvColumns, ...rows].map((row) => `${row.join(',')}\r\n`).join('')}`;
}
