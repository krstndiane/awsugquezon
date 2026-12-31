import home from '../pages/home.json' with { type: 'json' };
import about from '../pages/about.json' with { type: 'json' };
import events from '../pages/events.json' with { type: 'json' };
import event from '../pages/event.json' with { type: 'json' };
import join from '../pages/join.json' with { type: 'json' };
import confirm from '../pages/confirm.json' with { type: 'json' };
import seat from '../pages/seat.json' with { type: 'json' };
import contact from '../pages/contact.json' with { type: 'json' };
import privacy from '../pages/privacy.json' with { type: 'json' };
import admin from '../pages/admin.json' with { type: 'json' };

export const pages = {
  home,
  about,
  events,
  event,
  join,
  confirm,
  seat,
  contact,
  privacy,
  admin,
};

export type Pages = typeof pages;
export type PageName = keyof Pages;
