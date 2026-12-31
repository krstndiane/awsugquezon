import type { FieldErrorCode, JoinResponse } from '@cloud-quezon/contract';
import { joinRequestSchema, toFieldErrors, routes } from './contract';
import { form, errors, type FieldName } from '@cloud-quezon/content';
import { pages } from '@cloud-quezon/content/pages';
import { el, Failure, message, post } from './api';
const signup = el<HTMLFormElement>('join');
const button = el<HTMLButtonElement>('submit');
const problem = el('problem');
function show(fields: Record<string, FieldErrorCode>) {
  problem.textContent = errors.validation;
  for (const name of Object.keys(form.fields) as FieldName[]) {
    const code = fields[name];
    if (!code) continue;
    const field = form.fields[name];
    const messages: Record<string, string> = 'errors' in field ? field.errors : {};
    el(name + '-error').textContent = messages[code] ?? messages.required ?? errors.validation;
    signup
      .querySelectorAll('[name=' + name + ']')
      .forEach((input) => input.setAttribute('aria-invalid', 'true'));
  }
  const first = signup.querySelector<HTMLElement>('[aria-invalid=true]') ?? problem;
  if (first === problem) problem.textContent = pages.join.error;
  first.focus();
  first.scrollIntoView({ block: 'center' });
}
async function submit() {
  if (button.disabled) return;
  problem.textContent = '';
  signup.querySelectorAll('.error').forEach((node) => (node.textContent = ''));
  signup.querySelectorAll('[aria-invalid]').forEach((node) => node.removeAttribute('aria-invalid'));
  const data = new FormData(signup);
  const input: Record<string, unknown> = Object.fromEntries(data);
  for (const name of ['attendKickoff', 'isUnder18'])
    if (data.has(name)) input[name] = data.get(name) === 'true';
  for (const name of ['privacyConsent', 'emailUpdates']) input[name] = data.has(name);
  const result = joinRequestSchema.safeParse(input);
  if (!result.success) return show(toFieldErrors(result.error));
  button.disabled = true;
  button.textContent = form.submitting;
  el('progress').textContent = form.submitting;
  try {
    await post<JoinResponse>(routes.joinMember.path, result.data);
    signup.reset();
    el('signup').hidden = true;
    el('success').hidden = false;
    el('success').querySelector('h1')!.focus();
  } catch (error) {
    button.disabled = false;
    button.textContent = form.submit;
    if (error instanceof Failure && error.detail.code === 'VALIDATION_FAILED')
      return show(error.detail.fields);
    problem.textContent = message(error, pages.join.error);
    problem.focus();
  } finally {
    el('progress').textContent = '';
  }
}
signup.addEventListener('submit', (event) => {
  event.preventDefault();
  void submit();
});
button.disabled = false;
