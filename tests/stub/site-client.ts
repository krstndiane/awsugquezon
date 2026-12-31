/** The browser part of the stub website, as plain JavaScript text with the copy filled in. */
import { errors, form, labels } from '@cloud-quezon/content';
import { pages } from '@cloud-quezon/content/pages';

export const clientScript = (defect: string) => `
const copy = ${JSON.stringify({ errors, form, labels, pages })};
const broken = (name) => name === ${JSON.stringify(defect)};
const $ = (id) => document.getElementById(id);
const fill = (text, values) => text.replace(/{{(\\w+)}}/g, (_, name) => values[name] ?? 'TBA');

class Problem extends Error {
  constructor(status, body) { super('request failed'); this.status = status; this.error = body && body.error; }
}

async function call(method, path, body, accessToken) {
  const response = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', ...(accessToken ? { authorization: 'Bearer ' + accessToken } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.ok) return response.headers.get('content-type')?.startsWith('application/json') ? response.json() : response.text();
  throw new Problem(response.status, await response.json().catch(() => null));
}

function explain(problem) {
  if (!(problem instanceof Problem)) return copy.errors.network;
  if (problem.status === 429) return copy.errors.rateLimited;
  if (problem.status === 403) {
    return problem.error || broken('firewall-as-forbidden') ? copy.errors.forbidden : copy.errors.rateLimited;
  }
  return problem.error?.code === 'VALIDATION_FAILED' ? copy.errors.validation : copy.errors.server;
}

/** Shows a screen: heading, text and buttons. */
function show(box, { heading, text = '' }, buttons = []) {
  const title = Object.assign(document.createElement('h1'), { textContent: heading, tabIndex: -1 });
  const line = Object.assign(document.createElement('p'), { textContent: fill(text, {}) });
  box.replaceChildren(title, line, ...buttons.map(([name, press]) => {
    const button = Object.assign(document.createElement('button'), { textContent: name });
    button.addEventListener('click', press);
    return button;
  }));
  if (!broken('silent-results')) title.focus();
}

function readToken() {
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  if (!broken('token-stays')) history.replaceState(null, '', location.pathname);
  return /^[0-9a-f]{32,128}$/.test(token ?? '') ? token : null;
}

// --- Join ---

function joinPage(form) {
  const names = Object.keys(copy.form.fields);
  const setError = (name, code) => {
    const line = $(name + '-error');
    if (!line) return;
    line.textContent = code ? (copy.form.fields[name].errors[code] ?? copy.form.fields[name].errors.required) : '';
    line.hidden = !code;
    for (const input of form.querySelectorAll('[name="' + name + '"]')) {
      if (code && !broken('error-not-tied')) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  };
  const read = () => {
    const data = new FormData(form);
    const person = { privacyConsent: data.has('privacyConsent'), emailUpdates: data.has('emailUpdates'), website: data.get('website') };
    for (const name of ['fullName', 'email', 'occupation', 'organization', 'municipality', 'awsExperience', 'topicInterest']) person[name] = data.get(name);
    for (const name of ['isUnder18', 'attendKickoff']) person[name] = data.has(name) ? data.get(name) === 'true' : undefined;
    return person;
  };
  const showErrors = (found) => {
    for (const name of names) setError(name, found[name]);
    form.querySelector('[aria-invalid="true"]')?.focus();
  };
  let sending = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending && !broken('double-submit')) return;
    const person = read();
    const found = {};
    for (const name of names) {
      if (name === 'topicInterest' || name === 'emailUpdates') continue;
      if (person[name] === undefined || person[name] === false && name === 'privacyConsent' || String(person[name]).trim() === '') found[name] = 'required';
    }
    if (!found.email && !/^\\S+@\\S+\\.\\S+$/.test(person.email.trim())) found.email = 'invalid';
    $('problem').textContent = '';
    showErrors(found);
    if (Object.keys(found).length) return;
    sending = true;
    try {
      const { message } = await call('POST', '/api/members', person);
      const { success } = copy.pages.join;
      show(document.querySelector('main'), broken('reveals-address') ? { ...success, text: success.text + ' ' + person.email } : success);
      void message;
    } catch (problem) {
      $('problem').textContent = explain(problem);
      showErrors(problem.error?.fields ?? {});
      if (broken('loses-values')) form.reset();
    } finally {
      sending = false;
    }
  });
  call('GET', '/api/events').then(({ events }) => { 
    const closed = events[0].status === 'CLOSED';
    if (closed) {
      $('full').textContent = copy.pages.join.kickoffClosed;
      form.querySelector('[name="attendKickoff"][value="false"]').checked = true;
    }
    $('full').hidden = !closed && events[0].placesLeft > 0;
  }, () => {});
}

// --- Emailed links ---

function failed(box, page, problem, retry) {
  const code = problem.error?.code;
  if (code === 'TOKEN_EXPIRED') {
    show(box, page.expired, page.expired.button ? [[page.expired.button, () => { location.href = '/join'; }]] : []);
  } else if (code === 'TOKEN_INVALID') show(box, page.invalid);
  else show(box, page.error, [[copy.labels.actions.retry, retry]]);
}

function confirmPage(box) {
  const page = copy.pages.confirm;
  const token = readToken();
  if (!token) return show(box, page.invalid);
  let sending = false;
  const confirm = async () => {
    if (sending && !broken('double-confirm')) return;
    sending = true;
    try {
      const result = await call('POST', '/api/members/confirm', { token });
      const seat = result.seat?.status;
      show(box, result.alreadyConfirmed ? page.alreadyConfirmed : seat === 'RESERVED' ? page.seatReserved : seat === 'WAITING' ? page.waiting : page.confirmed);
    } catch (problem) {
      failed(box, page, problem, confirm);
    } finally {
      sending = false;
    }
  };
  show(box, page.ready, [[page.ready.button, confirm]]);
  if (broken('confirms-on-open')) confirm();
}

function seatPage(box) {
  const page = copy.pages.seat;
  const token = readToken();
  if (!token) return show(box, page.invalid);
  let sending = false;
  const showSeat = ({ seat }) => {
    if (seat.status === 'CANCELLED') return show(box, page.cancelled);
    const waiting = seat.status === 'WAITING';
    const cancel = async () => {
      if (sending) return;
      sending = true;
      try {
        showSeat(await call('POST', '/api/registrations/cancel', { token }));
      } catch (problem) {
        failed(box, page, problem, cancel);
      } finally {
        sending = false;
      }
    };
    const ask = () => show(box, { heading: page.cancel.confirmHeading, text: page.cancel.confirmText }, [
      [page.cancel.confirmButton, cancel],
      [page.cancel.keepButton, () => showSeat({ seat })],
    ]);
    show(box, waiting ? page.waiting : page.reserved, [[waiting ? page.cancel.waitingButton : page.cancel.button, broken('cancels-at-once') ? cancel : ask]]);
  };
  const load = () => call('POST', '/api/registrations/view', { token }).then(showSeat, (problem) => failed(box, page, problem, load));
  load();
}

// --- Event ---

async function eventPage(places) {
  const { event: text } = copy.labels;
  try {
    const { events: [event] } = await call('GET', '/api/events');
    if (event.status === 'CLOSED' && !broken('hides-closed')) {
      places.textContent = copy.pages.event.states.closed;
    } else if (event.placesLeft === 0) {
      places.textContent = text.full;
      $('register').textContent = copy.pages.event.register.waitingButton;
    } else {
      places.textContent = event.placesLeft === 1 ? text.onePlaceLeft : fill(text.placesLeft, { placesLeft: broken('fixed-places') ? 120 : event.placesLeft });
    }
  } catch {
    places.textContent = text.placesUnavailable;
  }
}

// --- Organizers ---

function adminPage(box) {
  const text = copy.pages.admin;
  const role = new URLSearchParams(location.search).get('as') ?? 'organizer';
  const maySeeAll = broken('all-roles-delete') || role !== 'organizer';
  let accessToken;
  let filters = {};
  let cursors = [null];

  const element = (tag, content, name) => {
    const made = Object.assign(document.createElement(tag), { textContent: content });
    if (name) made.id = name;
    return made;
  };
  const press = (name, action) => {
    const made = element('button', name);
    made.type = 'button';
    made.addEventListener('click', action);
    return made;
  };
  const signOut = (notice = '') => {
    accessToken = undefined;
    box.hidden = true;
    box.replaceChildren();
    $('signed-out').hidden = false;
    $('notice').textContent = notice;
  };
  const report = (problem) => {
    if (problem.status === 401) return signOut(text.sessionExpired);
    signOut(problem.status === 403 && problem.error ? text.forbidden : explain(problem));
  };

  async function load() {
    try {
      const sent = broken('filter-ignored') ? {} : broken('dates-ignored') ? { ...filters, from: '', to: '' } : filters;
      const query = new URLSearchParams({ ...Object.fromEntries(Object.entries(sent).filter(([, value]) => value)), ...(cursors.at(-1) ? { cursor: cursors.at(-1) } : {}) });
      const page = await call('GET', '/api/admin/members?' + query, null, accessToken);
      const seats = await call('GET', '/api/admin/events/kickoff-2027/registrations', null, accessToken);
      draw(page, seats);
    } catch (problem) {
      report(problem);
    }
  }

  function draw({ members, nextCursor }, seats) {
    const form = document.createElement('form');
    form.innerHTML = '<label>' + text.filters.status + ' <select name="status"><option value="">' + text.filters.all + '</option>'
      + Object.entries(text.members.statuses).map(([value, name]) => '<option value="' + value + '">' + name + '</option>').join('') + '</select></label> '
      + '<label>' + text.filters.from + ' <input type="date" name="from"></label> <label>' + text.filters.to + ' <input type="date" name="to"></label> <button>' + text.filters.apply + '</button>';
    for (const [name, value] of Object.entries(filters)) form.elements[name].value = value;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      filters = Object.fromEntries([...new FormData(form)].filter(([, value]) => value));
      cursors = [null];
      load();
    });
    form.append(press(text.filters.clear, () => { filters = {}; cursors = [null]; load(); }));

    const list = element('div', '');
    if (broken('loses-a-member')) members = members.slice(0, -1);
    for (const member of members) {
      const entry = document.createElement('details');
      const summary = element('summary', member.fullName + ' · ' + text.members.statuses[member.status]);
      if (broken('entry-needs-mouse')) summary.tabIndex = -1;
      const town = copy.form.fields.municipality.options[member.municipality];
      entry.append(summary, element('p', member.email), element('p', member.organization), element('p', town));
      if (maySeeAll) entry.append(press(text.delete.button, () => ask(member)));
      list.append(entry);
    }

    const parts = [press(text.signOut, () => signOut()), element('h2', text.members.heading), form];
    parts.push(members.length ? list : element('p', Object.keys(filters).length ? text.members.noResults : text.members.empty));
    if (cursors.length > 1) parts.push(press(text.paging.previous, () => { cursors.pop(); load(); }));
    if (nextCursor) parts.push(press(text.paging.next, () => { cursors.push(nextCursor); load(); }));
    if (maySeeAll) parts.push(element('p', text.export.note), press(text.export.button, download));
    const { event } = seats;
    parts.push(element('h2', text.seats.heading), element('p', fill(text.seats.count, event)));
    for (const [title, people, empty] of [[text.seats.reserved, seats.reserved, text.seats.emptyReserved], [text.seats.waiting, seats.waiting, text.seats.emptyWaiting]]) {
      parts.push(element('h3', title));
      const list = document.createElement('ul');
      list.append(...people.map((person) => element('li', person.fullName + ' ' + person.email)));
      parts.push(people.length ? list : element('p', empty));
    }
    box.replaceChildren(...parts);
    box.hidden = false;
    $('signed-out').hidden = true;
  }

  function ask(member) {
    const question = element('div', '', 'question');
    question.append(element('h2', text.delete.heading), element('p', fill(text.delete.text, member)),
      press(text.delete.confirmButton, async () => {
        try {
          if (!broken('delete-pretends')) await call('DELETE', '/api/admin/members/' + member.memberId, null, accessToken);
          $('notice').textContent = text.delete.success;
          load();
        } catch (problem) { report(problem); }
      }), press(copy.labels.actions.cancel, () => question.remove()));
    $('question')?.remove();
    box.prepend(question);
  }

  async function download() {
    const file = await call('GET', '/api/admin/members/export', null, accessToken);
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([file])), download: 'members.csv' });
    link.click();
  }

  $('sign-in').addEventListener('click', async () => {
    $('notice').textContent = '';
    ({ accessToken } = await call('POST', '/__local/token', { groups: [role] }));
    load();
  });
}

if ($('join')) joinPage($('join'));
if ($('confirm')) confirmPage($('confirm'));
if ($('seat')) seatPage($('seat'));
if ($('places')) eventPage($('places'));
if ($('organizer')) adminPage($('organizer'));
`;
