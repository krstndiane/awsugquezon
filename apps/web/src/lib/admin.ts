import { routes } from './contract';
import {
  type Member,
  type ListMembersResponse,
  type EventRegistrationsResponse,
} from '@cloud-quezon/contract';
import { form, fill, labels } from '@cloud-quezon/content';
import { pages } from '@cloud-quezon/content/pages';
import { configured, exchange, signIn, signOut } from './auth';
import { el, Failure, request, message } from './api';

const a = pages.admin;
const filters = el<HTMLFormElement>('filters');
const status = el('status');
const area = el('private');
const login = el('login');
const logout = el('out');
const dialog = el<HTMLDialogElement>('remove');
const rows = el('members');
const previous = el<HTMLButtonElement>('prev');
const next = el<HTMLButtonElement>('next');
const csv = el<HTMLButtonElement>('csv');
let bearer = '';
let manage = false;
let query = new URLSearchParams();
let cursors = [''];
let more: string | null = null;
let busy = false;
function clear() {
  bearer = '';
  area.hidden = true;
  logout.hidden = true;
  login.hidden = false;
  dialog.close();
  for (const node of [rows, el('reserved'), el('waiting'), el('warning'), el('total')])
    node.replaceChildren();
}
function handle(error: unknown, fallback: string) {
  if (error instanceof Failure && ['UNAUTHENTICATED', 'FORBIDDEN'].includes(error.detail.code)) {
    clear();
    status.textContent = error.detail.code === 'FORBIDDEN' ? a.forbidden : a.sessionExpired;
    logout.hidden = false;
  } else status.textContent = message(error, fallback);
  status.focus();
}
function api(path: string, method = 'GET') {
  return request(path, { method, headers: { Authorization: 'Bearer ' + bearer } });
}
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}
function memberRow(member: Member) {
  const details = document.createElement('details');
  const c = a.members.columns;
  const f = form.fields;
  const yn = (v: boolean) => (v ? form.yes : form.no);
  details.append(node('summary', member.fullName + ' · ' + a.members.statuses[member.status]));
  const dl = document.createElement('dl');
  const values = {
    email: member.email,
    occupation: f.occupation.options[member.occupation],
    organization: member.organization,
    municipality: f.municipality.options[member.municipality],
    awsExperience: f.awsExperience.options[member.awsExperience],
    topicInterest: member.topicInterest ?? '—',
    isUnder18: yn(member.isUnder18),
    attendKickoff: yn(member.attendKickoff),
    emailUpdates: yn(member.emailUpdates),
    createdAt: new Date(member.createdAt).toLocaleDateString('en-PH', {
      timeZone: 'Asia/Manila',
      dateStyle: 'medium',
    }),
  };
  for (const key of Object.keys(values) as (keyof typeof values)[]) {
    const row = document.createElement('div');
    row.append(node('dt', c[key]), node('dd', values[key]));
    dl.append(row);
  }
  details.append(dl);
  if (manage) {
    const button = node('button', a.delete.button);
    button.onclick = () => {
      dialog.returnValue = '';
      el('warning').textContent = fill(a.delete.text, { fullName: member.fullName });
      dialog.onclose = () => {
        if (dialog.returnValue === 'yes') void remove(member.memberId);
      };
      dialog.showModal();
    };
    details.append(button);
  }
  return details;
}
async function seats() {
  const s = a.seats;
  const info = el('seatStatus');
  info.textContent = s.loading;
  el('lists').hidden = true;
  try {
    const result = await api(routes.listEventRegistrations.path.replace('{id}', 'kickoff-2027'));
    const { event, reserved, waiting } = (await result.json()) as EventRegistrationsResponse;
    if (!bearer) return;
    info.textContent =
      fill(s.count, { placesTaken: event.placesTaken, limit: event.limit }) +
      (event.placesLeft ? '' : ' · ' + s.full);
    for (const [id, list, empty] of [
      ['reserved', reserved, 'emptyReserved'],
      ['waiting', waiting, 'emptyWaiting'],
    ] as const) {
      el(id).replaceChildren(
        ...list.map((person) => node('li', person.fullName + ' · ' + person.email)),
      );
      el(empty).hidden = list.length > 0;
    }
    el('lists').hidden = false;
  } catch (error) {
    info.textContent = s.error;
    handle(error, s.error);
  }
}
function lock(value: boolean) {
  busy = value;
  filters.inert = value;
  rows.inert = value;
  previous.disabled = value || cursors.length === 1;
  next.disabled = value || !more;
  csv.disabled = value;
}
async function list(params: URLSearchParams, stack: string[]) {
  const info = el('membersStatus');
  info.textContent = a.members.loading;
  try {
    const search = new URLSearchParams(params);
    let cursor = stack.at(-1);
    let data: ListMembersResponse;
    const seen = new Set<string>();
    do {
      if (cursor) {
        if (seen.has(cursor)) throw new Error();
        seen.add(cursor);
        search.set('cursor', cursor);
      }
      const response = await api(routes.listMembers.path + '?' + search.toString());
      data = (await response.json()) as ListMembersResponse;
      if (!bearer) return false;
      cursor = data.nextCursor ?? undefined;
    } while (!data.members.length && cursor);
    // A cursor can point just past the final member. Keep the current rows
    // and history until a forward request actually returns another page.
    if (!data.members.length && stack.length > cursors.length) {
      more = null;
      info.textContent = '';
      return true;
    }
    query = params;
    cursors = stack;
    more = data.nextCursor;
    el('total').textContent = String(data.confirmedTotal);
    rows.replaceChildren(...data.members.map(memberRow));
    info.textContent = data.members.length
      ? ''
      : params.size
        ? a.members.noResults
        : a.members.empty;
    area.hidden = false;
    el('export').hidden = !manage;
    if (!data.members.length) info.focus();
    return true;
  } catch (error) {
    info.textContent = a.members.error;
    handle(error, a.members.error);
    return false;
  }
}
async function refresh(params: URLSearchParams, stack = [''], withSeats = false) {
  if (busy) return;
  lock(true);
  status.textContent = withSeats ? a.members.loading : '';
  const loaded = await list(params, stack);
  if (loaded && withSeats) {
    status.textContent = '';
    el('membersHeading').focus();
    await seats();
  }
  if (!loaded && area.hidden) login.hidden = false;
  lock(false);
  if (loaded && !withSeats) rows.querySelector('summary')?.focus();
}
async function remove(id: string) {
  if (busy) return;
  lock(true);
  status.textContent = a.delete.loading;
  try {
    await api(routes.deleteMember.path.replace('{id}', encodeURIComponent(id)), 'DELETE');
    rows.replaceChildren();
    el('lists').hidden = true;
    status.textContent = a.delete.success;
    if (await list(query, [''])) await seats();
    status.focus();
  } catch (error) {
    handle(error, a.delete.error);
  } finally {
    lock(false);
  }
}
async function download() {
  if (busy) return;
  lock(true);
  status.textContent = a.export.loading;
  try {
    const response = await api(routes.exportMembers.path + '?' + query.toString());
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = 'members.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    status.textContent = '';
  } catch (error) {
    handle(error, a.export.error);
  } finally {
    lock(false);
    if (!status.textContent) csv.focus();
  }
}
async function enter(params?: URLSearchParams) {
  login.hidden = true;
  status.textContent = a.signingIn;
  try {
    const session = params ? await exchange(params) : await signIn();
    if (!session) return;
    bearer = session.accessToken;
    manage = routes.exportMembers.access.some((group) => session.groups.includes(group));
    logout.hidden = false;
    await refresh(new URLSearchParams(), [''], true);
  } catch (error) {
    clear();
    status.textContent =
      error instanceof Failure && error.detail.code !== 'RATE_LIMITED'
        ? a.signInError
        : message(error, a.signInError);
  }
}
el('in').onclick = () => void enter();
logout.onclick = () => {
  clear();
  signOut();
};
previous.onclick = () => void refresh(query, cursors.slice(0, -1));
next.onclick = () => {
  if (more) void refresh(query, [...cursors, more]);
};
csv.onclick = () => void download();
const from = el<HTMLInputElement>('from');
const to = el<HTMLInputElement>('to');
from.oninput = () => (to.min = from.value);
filters.onsubmit = (event) => {
  event.preventDefault();
  const params = new URLSearchParams();
  for (const [key, value] of new FormData(filters))
    if (typeof value === 'string' && value) params.set(key, value);
  void refresh(params);
};
filters.onreset = () => {
  to.min = '';
  void refresh(new URLSearchParams());
};
window.addEventListener('pagehide', clear);
const params = new URLSearchParams(location.search);
if (params.has('code') || params.has('error')) {
  history.replaceState(null, '', location.pathname);
  void enter(params);
} else if (!configured) {
  status.textContent = labels.tba;
  el<HTMLButtonElement>('in').disabled = true;
}
