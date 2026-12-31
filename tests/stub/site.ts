/**
 * A plain stand-in for the website, written from the brief and content/. It exists only to check
 * the browser tests themselves (see stub/prove.ts). It is not a design and is never published.
 */
import { createServer, request as forward } from 'node:http';
import { fill, form, labels, privacyNoticeVersion } from '@cloud-quezon/content';
import { pages } from '@cloud-quezon/content/pages';
import { apiPort, webPort } from '../support/env.ts';
import { clientScript } from './site-client.ts';
import type { SiteDefect } from './defects.ts';

const broken = (defect: SiteDefect) => process.env.STUB_BREAK === defect;

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const tba = (text: string) => escape(text.replace(/\{\{\w+\}\}/g, 'TBA'));

const styles = `
@font-face { font-family: none; src: local("none"); }
* { box-sizing: border-box; }
body { margin: 0; background: #fbf5e9; color: #161e2d; font: 18px/1.6 sans-serif; overflow-wrap: anywhere; }
header, footer { background: #161e2d; color: #fff; padding: 12px 16px; }
header a, footer a { color: #fff; margin-right: 12px; }
main { padding: 24px 16px; max-width: 900px; }
h1, h2 { color: #7a4a26; line-height: 1.2; }
a { color: #336823; }
button, .button { background: #7a4a26; color: #fff; border: 0; padding: 12px 20px; font: inherit; }
input, select { font: inherit; max-width: 100%; }
fieldset { margin: 16px 0; min-width: 0; }
.first { min-height: 120vh; }
.trap { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.error { color: #9b1c1c; }
[hidden] { display: none; }
${
  broken('no-focus-ring')
    ? ':focus, :focus-visible { outline: none !important; }'
    : ':focus { outline: 3px solid #3e7d2b; outline-offset: 2px; } header :focus, footer :focus { outline-color: #ff9900; }'
}
.skip:not(:focus) { position: absolute; left: -999px; }
${broken('low-contrast') ? 'main p { color: #ff9900; }' : ''}
${broken('admin-low-contrast') ? 'details p { color: #ff9900; }' : ''}
${broken('too-wide') ? 'main { min-width: 500px; }' : ''}
${broken('ignores-reduced-motion') ? '@keyframes float { to { transform: translateY(9px); } } h1 { animation: float 2s infinite; }' : ''}
`;

const skipLink = `<a class="skip" href="${broken('skip-link-broken') ? '#top' : '#main'}">${labels.skipToContent}</a>`;
const header = `<header>${broken('skip-link-late') ? '' : skipLink}<nav aria-label="Main">
<a href="/">${labels.nav.home}</a><a href="/about">${labels.nav.about}</a>
<a href="/events">${labels.nav.events}</a><a href="/contact">${labels.nav.contact}</a>
</nav>${broken('skip-link-late') ? skipLink : ''}</header>`;

const layout = (title: string, body: string, script = true, top = header) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/site.css">
${script ? '<script type="module" src="/site.js"></script>' : ''}
${broken('inline-script') ? '<script>window.inline = true;</script>' : ''}
</head>
<body>
${top}
<main id="main" tabindex="-1">${body}</main>
<footer><p>${escape(labels.footer.notice)}</p>
<a href="/about">${labels.nav.about}</a><a href="/events">${labels.nav.events}</a>
<a href="/contact">${labels.nav.contact}</a><a href="/privacy">${labels.footer.privacyLink}</a></footer>
</body>
</html>`;

const { fields } = form;

const errorLine = (name: string) => `<p class="error" id="${name}-error" hidden></p>`;

const text = (name: 'fullName' | 'email' | 'organization' | 'topicInterest') => `
<p>${
  broken('missing-label') && name === 'organization'
    ? escape(fields[name].label)
    : `<label for="${name}">${escape(fields[name].label)}</label>`
}<br>
<input id="${name}" name="${name}" type="${name === 'email' ? 'email' : 'text'}" aria-describedby="${name}-help ${name}-error">
<br><span id="${name}-help">${escape(fields[name].help)}</span></p>${errorLine(name)}`;

const list = (name: 'occupation' | 'municipality' | 'awsExperience') => `
<p><label for="${name}">${escape(fields[name].label)}</label><br>
<select id="${name}" name="${name}" aria-describedby="${name}-error">
<option value="">${form.selectPlaceholder}</option>
${Object.entries(fields[name].options)
  .map(([value, label]) => `<option value="${value}">${escape(label)}</option>`)
  .join('')}
</select></p>${errorLine(name)}`;

const yesOrNo = (name: 'isUnder18' | 'attendKickoff') => `
<fieldset aria-describedby="${name}-error"><legend>${escape(fields[name].label)}</legend>
<label><input type="radio" name="${name}" value="true"> ${form.yes}</label>
<label><input type="radio" name="${name}" value="false"> ${form.no}</label>
</fieldset>${errorLine(name)}`;

const joinPage = `
<h1>${pages.join.heading}</h1><p>${pages.join.intro}</p><p id="full" hidden>${pages.join.kickoffFull}</p>
<form id="join" novalidate>
${text('fullName')}${text('email')}${list('occupation')}${text('organization')}${list('municipality')}
${list('awsExperience')}${text('topicInterest')}${yesOrNo('isUnder18')}${yesOrNo('attendKickoff')}
<div class="trap" aria-hidden="true"><label>${form.spamTrap.label}<input name="website" tabindex="-1" autocomplete="off"></label></div>
<p><input type="checkbox" id="privacyConsent" name="privacyConsent" aria-describedby="privacyConsent-error">
<label for="privacyConsent">${escape(fields.privacyConsent.label)}</label>
<a href="/privacy">${fields.privacyConsent.linkLabel}</a></p>${errorLine('privacyConsent')}
<p><input type="checkbox" id="emailUpdates" name="emailUpdates"${broken('updates-preticked') ? ' checked' : ''}>
<label for="emailUpdates">${escape(fields.emailUpdates.label)}</label></p>
<p class="error" id="problem" role="alert"></p>
<button>${form.submit}</button>
</form>`;

const eventPage = `
<h1>${pages.event.heading}</h1><p>${pages.event.summary}</p>
<h2>${pages.event.details.heading}</h2><p>${pages.event.details.date}</p>
<p>${labels.event.time}: <span>TBA</span></p><p>${labels.event.venue}: <span>TBA</span></p>
<p id="places" role="status">${labels.event.placesLoading}</p>
<a class="button" id="register" href="/join">${pages.event.register.button}</a>`;

const { admin } = pages;
const adminPage = `
<h1>${admin.heading}</h1><p id="notice" role="status"></p>
<div id="signed-out"><p>${admin.signedOut.text}</p><button id="sign-in">${admin.signedOut.button}</button></div>
<div id="organizer" hidden></div>`;

const about = pages.about;
const routes: Record<string, string> = {
  '/': layout(
    pages.home.meta.title,
    `<div class="first"><h1>${pages.home.heading}</h1><p>${pages.home.purpose}</p>
<h2>${pages.home.nextEvent.heading}</h2><p>${pages.home.nextEvent.name}, ${pages.home.nextEvent.date}</p>
${broken('crowded-home') ? '<h2>Our sponsors</h2>' : ''}
<a class="button" href="/join">${pages.home.joinButton}</a></div>`,
    true,
    broken('home-has-menu') ? header : '',
  ),
  '/about': layout(
    about.meta.title,
    `<h1>${about.heading}</h1><p>${about.intro}</p><h2>${about.team.heading}</h2><ul>
${about.team.members.map(({ name, role }) => `<li><strong>${name}</strong> <span>${role}</span></li>`).join('')}
</ul><a href="${about.philippines.url}">${about.philippines.linkLabel}</a>`,
  ),
  '/events': layout(
    pages.events.meta.title,
    `<h1>${pages.events.heading}</h1><p>${pages.events.intro}</p>
<h2>${pages.event.heading}</h2><a href="/events/kickoff-2027">${pages.events.detailsLink}</a>`,
  ),
  '/events/kickoff-2027': layout(pages.event.meta.title, eventPage),
  '/join': layout(pages.join.meta.title, joinPage),
  '/confirm': layout(pages.confirm.meta.title, '<div id="confirm"><h1>…</h1></div>'),
  '/seat': layout(pages.seat.meta.title, `<div id="seat"><h1>${pages.seat.heading}</h1></div>`),
  '/contact': layout(
    pages.contact.meta.title,
    `<h1>${pages.contact.heading}</h1><p>${pages.contact.intro}</p><p>${pages.contact.social.empty}</p>
<h2>${pages.contact.partners.heading}</h2><p>${tba(pages.contact.partners.text)}</p>`,
  ),
  '/privacy': layout(
    pages.privacy.meta.title,
    `<h1>${pages.privacy.heading}</h1><p>${pages.privacy.status}</p><p>${privacyNoticeVersion}</p>`,
  ),
  '/admin': layout(admin.meta.title, adminPage),
};
const notFound = layout(
  labels.siteName,
  `<h1>${fill('404', {})}</h1><p>We couldn't find that page.</p>`,
  false,
);

const files: Record<string, [string, string]> = {
  '/site.css': ['text/css', styles],
  '/site.js': ['text/javascript', clientScript(process.env.STUB_BREAK ?? '')],
};

createServer((incoming, response) => {
  const { pathname } = new URL(incoming.url ?? '/', 'http://stub');
  if (/^\/(?:api|__local)\//.test(pathname)) {
    const { method, headers, url } = incoming;
    const upstream = forward(
      { host: 'localhost', port: apiPort, method, headers, path: url },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    upstream.on('error', () => response.writeHead(502).end());
    incoming.pipe(upstream);
    return;
  }
  const file = files[pathname];
  if (file) {
    response.writeHead(200, { 'content-type': file[0] }).end(file[1]);
    return;
  }
  const html = routes[pathname.replace(/(.)\/$/, '$1')];
  response
    .writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
    .end(html ?? notFound);
}).listen(webPort, () => console.log(`Stub site on ${webPort}`));
