/**
 * Short sounds made in the browser, without audio files. Call these only from a click, tap or key
 * press. Every sound also has visible text, and a browser without audio stays silent.
 */
type Note = { at: number; from: number; to?: number; length: number; gain: number };

const KEY = 'sound';
let choice: boolean | undefined;
let context: AudioContext | undefined;
let playing: GainNode | undefined;

export function isOn() {
  if (choice === undefined) {
    choice = true;
    try {
      choice = localStorage.getItem(KEY) !== 'off';
    } catch {
      // Storage is blocked: the choice lasts for this page only
    }
  }
  return choice;
}
export function setOn(on: boolean) {
  choice = on;
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // As above
  }
  if (!on) hush();
}
function hush() {
  if (!playing || !context) return;
  playing.gain.cancelScheduledValues(context.currentTime);
  playing.gain.setTargetAtTime(0, context.currentTime, 0.006);
  playing = undefined;
}
/** Starts the audio inside the person's action, for a sound that follows after waiting. */
export function prepare() {
  if (!isOn()) return undefined;
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') context.resume().catch(() => undefined);
    return context;
  } catch {
    return undefined;
  }
}
function play(notes: Note[]) {
  const audio = prepare();
  if (!audio) return;
  try {
    hush();
    const out = audio.createGain();
    out.connect(audio.destination);
    playing = out;
    const start = audio.currentTime + 0.005;
    for (const { at, from, to = from, length, gain } of notes) {
      const tone = audio.createOscillator();
      const level = audio.createGain();
      const begin = start + at;
      tone.frequency.setValueAtTime(from, begin);
      if (to !== from) tone.frequency.exponentialRampToValueAtTime(to, begin + length * 0.7);
      level.gain.setValueAtTime(0.0001, begin);
      level.gain.linearRampToValueAtTime(gain, begin + 0.004);
      level.gain.exponentialRampToValueAtTime(0.0001, begin + length);
      tone.connect(level).connect(out);
      tone.start(begin);
      tone.stop(begin + length);
    }
  } catch {
    // Sound is an extra, so a failure stays silent
  }
}
/** A wooden bar: the note, and a short, higher overtone. */
const bar = (at: number, note: number, length: number): Note[] => [
  { at, from: note, length, gain: 0.075 },
  { at, from: note * 4, length: length * 0.3, gain: 0.02 },
];

/** A soft knock on a coconut. */
export const tap = () =>
  play([
    { at: 0, from: 880, to: 420, length: 0.07, gain: 0.1 },
    { at: 0, from: 1900, to: 1100, length: 0.025, gain: 0.03 },
  ]);
/** Something needs attention: two low, gentle notes. */
export const trouble = () =>
  play([
    { at: 0, from: 233, length: 0.12, gain: 0.11 },
    { at: 0.11, from: 185, length: 0.13, gain: 0.11 },
  ]);
/** The form was sent: a warm rise on a small marimba. */
export const sent = () =>
  play([...bar(0, 523.25, 0.3), ...bar(0.13, 659.25, 0.3), ...bar(0.26, 783.99, 0.4)]);
/** The ninja jumps. */
export const cheer = () =>
  play([
    ...bar(0, 587.33, 0.16),
    ...bar(0.09, 739.99, 0.16),
    ...bar(0.18, 880, 0.16),
    ...bar(0.3, 1174.66, 0.3),
  ]);
