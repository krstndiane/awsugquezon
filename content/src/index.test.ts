import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { emails } from './emails.ts';
import { errors, fill, form, labels, privacyNoticeVersion } from './index.ts';
import { pages } from './pages.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const jsonFiles = (folder: string) =>
  readdirSync(new URL(`${folder}/`, root)).filter((file) => file.endsWith('.json'));
const camel = (file: string) =>
  file.replace('.json', '').replace(/-(\w)/g, (_match, letter: string) => letter.toUpperCase());
const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return Object.values(value as object).flatMap(strings);
}

const exported: Record<string, object> = { pages, emails, shared: { errors, form, labels } };

describe.each(Object.keys(exported))('%s', (folder) => {
  test('every file parses, has no empty text and is exported', () => {
    for (const file of jsonFiles(folder)) {
      const data: unknown = JSON.parse(read(`${folder}/${file}`));
      expect(exported[folder], file).toHaveProperty(camel(file), data);
      for (const text of strings(data)) expect(text.trim(), file).not.toBe('');
    }
    expect(Object.keys(exported[folder]!)).toHaveLength(jsonFiles(folder).length);
  });
});

test('every page has a title and a description', () => {
  for (const [name, page] of Object.entries(pages)) {
    expect(page.meta.title, name).toBeTruthy();
    expect(page.meta.description, name).toBeTruthy();
  }
});

test('every email has a subject, text and one action whose link is in the text', () => {
  for (const [name, email] of Object.entries(emails)) {
    expect(Object.keys(email).sort(), name).toEqual(['action', 'subject', 'text']);
    expect(email.action.label, name).toBeTruthy();
    expect(email.action.url, name).toMatch(/^\{\{\w+Url\}\}$/);
    expect(email.text, name).toContain(email.action.url);
  }
});

test('the form covers every field in the brief, each with a label', () => {
  expect(Object.keys(form.fields).sort()).toEqual(
    [
      'fullName',
      'email',
      'occupation',
      'organization',
      'municipality',
      'awsExperience',
      'topicInterest',
      'isUnder18',
      'attendKickoff',
      'privacyConsent',
      'emailUpdates',
    ].sort(),
  );
  for (const [name, field] of Object.entries(form.fields)) expect(field.label, name).toBeTruthy();
});

test('municipalities are the 41 places in Quezon plus outside_quezon', () => {
  const keys = Object.keys(form.fields.municipality.options);
  expect(keys).toHaveLength(42);
  expect(keys).toContain('outside_quezon');
});

test('every placeholder is documented in the README', () => {
  const readme = read('README.md');
  const used = new Set([
    ...strings(exported).flatMap(placeholders),
    ...placeholders(read('pages/privacy.md')),
  ]);
  for (const name of used) expect(readme).toContain(`\`{{${name}}}\``);
});

test('the privacy notice is marked as a draft and shows the saved version', () => {
  const notice = read('pages/privacy.md');
  expect(notice).toContain(pages.privacy.status);
  expect(notice).toContain(`Version ${privacyNoticeVersion}.`);
});

test('fill replaces placeholders and rejects missing values', () => {
  expect(fill('{{a}} of {{b}}', { a: 1, b: 'two' })).toBe('1 of two');
  expect(() => fill('{{missing}}', {})).toThrow('{{missing}}');
  expect(() => fill('{{constructor}}', {})).toThrow('{{constructor}}');
});

test('a closed event has its own text', () => {
  expect(labels.event.closed).toBeTruthy();
  expect(pages.event.states.closed).toBeTruthy();
  expect(pages.join.kickoffClosed).toBeTruthy();
});

test('the Join page texts take the slots the website fills', () => {
  const { timeNote, stepLabel, errorSummary, freeNote } = pages.join;
  expect(placeholders(timeNote)).toEqual(['minutes']);
  expect(placeholders(stepLabel)).toEqual(['step', 'total']);
  expect(placeholders(errorSummary.many)).toEqual(['count']);
  expect(placeholders(errorSummary.one)).toEqual([]);
  expect(placeholders(freeNote)).toEqual([]);
});
