import { cheer, isOn, setOn, tap } from './sound';

const button = document.querySelector<HTMLButtonElement>('.sound')!;
const update = () => button.setAttribute('aria-pressed', String(isOn()));
button.addEventListener('click', () => {
  setOn(!isOn());
  update();
  tap();
});
// The menu that moves the story, and the ninja in it
document.addEventListener('click', (event) => {
  if ((event.target as Element).closest('a[href^="#"]')) tap();
});
addEventListener('ninja', cheer);
update();
