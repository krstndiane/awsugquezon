import { labels } from '@cloud-quezon/content';
import { pages } from '@cloud-quezon/content/pages';
import type { ListEventsResponse } from '@cloud-quezon/contract';
import { el, request } from './api';

const { story } = pages.home;
const root = document.documentElement;

/** The still page: the same words without the 3D scene. */
function still() {
  const deep = scrollY > innerHeight;
  root.classList.remove('grove');
  if (deep) document.getElementById(location.hash.slice(1) || 'hero')?.scrollIntoView();
}

async function places() {
  const left = el('left');
  try {
    const { events } = (await (await request('/api/events')).json()) as ListEventsResponse;
    const event = events.find((e) => e.eventId === 'kickoff-2027');
    if (!event || event.status === 'CLOSED') left.textContent = story.kickoff.closed;
    else left.textContent = event.placesLeft ? String(event.placesLeft) : story.kickoff.full;
    if (event?.venue) el('venue').textContent = event.venue;
    if (event?.startTime) {
      const [hour = 0, minute = 0] = event.startTime.split(':').map(Number);
      el('time').textContent =
        `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
    }
  } catch {
    left.textContent = labels.tba;
  }
}

async function scene() {
  try {
    const { start } = await import('../grove/director.js');
    await start(story.scene, still);
    root.classList.add('ready');
  } catch (error) {
    console.warn('The 3D scene could not start.', error instanceof Error ? error.name : '');
    still();
  }
}

void places();
// Two frames, so the first picture is on the screen before the heavy work starts
if (root.classList.contains('grove'))
  requestAnimationFrame(() => requestAnimationFrame(() => void scene()));
