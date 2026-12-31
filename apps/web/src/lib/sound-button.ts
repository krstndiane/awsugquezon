import { cheer, isOn, prepare, setOn, tap } from './sound';

const button = document.querySelector<HTMLButtonElement>('.sound')!;
const update = () => button.setAttribute('aria-pressed', String(isOn()));
button.addEventListener('click', () => {
  setOn(!isOn());
  update();
});
const control = (event: Event) =>
  (event.target as Element).closest<HTMLAnchorElement | HTMLButtonElement>('a[href], button');
/** Long enough for the tap to be heard before the page changes, too short to feel slow. */
const LEAVE = 180;

// Pressing down wakes the audio without a sound, so the click that follows is heard at once
for (const type of ['pointerdown', 'keydown'])
  document.addEventListener(type, (event) => control(event) && prepare(), { passive: true });

document.addEventListener('click', (event) => {
  const used = control(event);
  if (!used) return;
  tap();
  if (!isOn() || event.defaultPrevented || !(used instanceof HTMLAnchorElement)) return;
  const elsewhere =
    event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  const samePage = used.href.split('#')[0] === location.href.split('#')[0];
  if (elsewhere || samePage || used.target || used.download || !used.protocol.startsWith('http'))
    return;
  event.preventDefault();
  setTimeout(() => location.assign(used.href), LEAVE);
});
addEventListener('ninja', cheer);
update();
