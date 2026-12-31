import type { FieldErrorCode, JoinResponse } from '@cloud-quezon/contract';
import { joinRequestSchema, toFieldErrors, routes } from './contract';
import { form, errors, fill, type FieldName } from '@cloud-quezon/content';
import { pages } from '@cloud-quezon/content/pages';
import { prepare, sent, tap, trouble } from './sound';
import { el, Failure, message, post } from './api';
const signup = el<HTMLFormElement>('join');
const button = el<HTMLButtonElement>('submit');
const problem = el('problem');
/** In the order the page shows them, so the first mistake is also the topmost one. */
const names = [...signup.querySelectorAll('.error')].map(
  (node) => node.id.replace(/-error$/, '') as FieldName,
);
/** Fields the person has typed in or chosen, so an untouched form never shows an error. */
const touched = new Set<string>();
const inputs = (name: string) =>
  [...signup.querySelectorAll<HTMLInputElement>(`[name=${name}]`)].filter((i) => !i.disabled);

function read() {
  const data = new FormData(signup);
  const input: Record<string, unknown> = Object.fromEntries(data);
  if (data.has('attendKickoff')) input.attendKickoff = data.get('attendKickoff') === 'true';
  const age = el<HTMLInputElement>('age').value.trim();
  input.age = /^\d+$/.test(age) ? Number(age) : age;
  for (const name of ['privacyConsent', 'emailUpdates']) input[name] = data.has(name);
  return joinRequestSchema.safeParse(input);
}
function mark(name: FieldName, code?: FieldErrorCode) {
  const field = form.fields[name];
  const messages: Record<string, string> = 'errors' in field ? field.errors : {};
  el(name + '-error').textContent = code
    ? (messages[code] ?? messages.required ?? errors.validation)
    : '';
  for (const input of inputs(name))
    if (code) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  el('fixes').querySelector(`[data-field=${name}]`)?.toggleAttribute('hidden', !code);
}
/** Checks one field against the same rules as the whole form. */
function check(name: FieldName) {
  const result = read();
  mark(name, result.success ? undefined : toFieldErrors(result.error)[name]);
}
function summarize() {
  const count = el('fixes').querySelectorAll('li:not([hidden])').length;
  el('summary').hidden = !count;
  el('count').textContent =
    count === 1 ? pages.join.errorSummary.one : fill(pages.join.errorSummary.many, { count });
}
function show(fields: Record<string, FieldErrorCode>) {
  const wrong = names.filter((name) => fields[name]);
  el('fixes').replaceChildren(
    ...wrong.map((name) => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      item.dataset.field = name;
      link.href = '#' + name;
      // Consent has a whole sentence as its label, so its message names it better
      link.textContent =
        name === 'privacyConsent' ? form.fields[name].errors.required : form.fields[name].label;
      link.addEventListener('click', (event) => {
        event.preventDefault();
        focus(name);
      });
      item.append(link);
      return item;
    }),
  );
  for (const name of names) mark(name, fields[name]);
  summarize();
  trouble();
  const first = wrong[0];
  if (first) return focus(first);
  problem.textContent = pages.join.error;
  problem.focus();
}
function focus(name: string) {
  const [first] = inputs(name);
  first?.focus();
  first?.scrollIntoView({ block: 'center' });
}
async function submit() {
  if (button.disabled) return;
  problem.textContent = '';
  for (const name of names) mark(name);
  el('summary').hidden = true;
  const result = read();
  if (!result.success) return show(toFieldErrors(result.error));
  prepare();
  button.disabled = true;
  button.textContent = form.submitting;
  el('progress').textContent = form.submitting;
  try {
    await post<JoinResponse>(routes.joinMember.path, result.data);
    // The same sound for every accepted form, so it says nothing about the email address
    sent();
    signup.reset();
    el('signup').hidden = true;
    el('pitch').hidden = true;
    el('success').hidden = false;
    scrollTo(0, 0);
    el('success').querySelector('h1')!.focus();
  } catch (error) {
    button.disabled = false;
    button.textContent = form.submit;
    if (error instanceof Failure && error.detail.code === 'VALIDATION_FAILED')
      return show(error.detail.fields);
    trouble();
    problem.textContent = message(error, pages.join.error);
    problem.focus();
  } finally {
    el('progress').textContent = '';
  }
}
const fieldOf = (event: Event) =>
  names.find((name) => name === (event.target as HTMLInputElement).name);
/** The note for people under 18. One digit may be the start of a higher age, so wait for the rest. */
function guardian(event: Event) {
  const value = (event.target as HTMLInputElement).value.trim();
  const minor = /^\d+$/.test(value) && Number(value) > 0 && Number(value) < 18;
  if (!minor || value.length > 1 || event.type === 'change') el('age-help').hidden = !minor;
}
signup.addEventListener('input', (event) => {
  const name = fieldOf(event);
  if (!name) return;
  touched.add(name);
  if (name === 'age') guardian(event);
  // An error goes away as soon as the answer is right, and never appears while typing
  if (el(name + '-error').textContent) {
    check(name);
    summarize();
  }
});
signup.addEventListener('change', (event) => {
  if (fieldOf(event) === 'age') guardian(event);
  if (/radio|checkbox/.test((event.target as HTMLInputElement).type)) tap();
});
signup.addEventListener('focusout', (event) => {
  const name = fieldOf(event);
  if (!name || !touched.has(name) || button.disabled) return;
  check(name);
});
signup.addEventListener('submit', (event) => {
  event.preventDefault();
  void submit();
});
button.disabled = false;
