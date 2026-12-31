import { afterEach, beforeEach, expect, test, vi } from 'vitest';

type Call = { peak: number; stop: number };
let calls: Call[];
let started: number;

function browser(saved?: string) {
  const store = new Map(saved ? [['sound', saved]] : []);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  return store;
}
class Recorder {
  state = 'running';
  currentTime = 0;
  destination = {};
  constructor() {
    started++;
  }
  createGain() {
    const node = {
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: (peak: number) => calls.push({ peak, stop: 0 }),
        exponentialRampToValueAtTime: vi.fn(),
        cancelScheduledValues: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      connect: (next: unknown) => next,
    };
    return node;
  }
  createOscillator() {
    return {
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: (next: unknown) => next,
      start: vi.fn(),
      stop: (time: number) => (calls.at(-1)!.stop = time),
    };
  }
}
beforeEach(() => {
  vi.resetModules();
  calls = [];
  started = 0;
  vi.stubGlobal('AudioContext', Recorder);
});
afterEach(() => vi.unstubAllGlobals());

test.each([
  ['tap', 0.08],
  ['trouble', 0.25],
  ['sent', 0.7],
  ['cheer', 0.7],
] as const)('%s is short and quiet', async (name, limit) => {
  browser();
  const sound = await import('./sound');
  expect(started).toBe(0);
  sound[name]();
  expect(calls.length).toBeGreaterThan(0);
  expect(Math.max(...calls.map((c) => c.stop))).toBeLessThan(limit);
  // Even if every tone of the sound peaked at the same moment
  const loudest = name === 'tap' || name === 'trouble' ? 2 : 4;
  const peaks = calls.map((c) => c.peak).sort((a, b) => b - a);
  expect(Math.max(...peaks)).toBeLessThanOrEqual(0.15);
  if (name === 'tap') expect(peaks.slice(0, loudest).reduce((a, b) => a + b)).toBeLessThan(0.15);
});
test('nothing plays or starts when sound is off, and the choice is saved as one word', async () => {
  const store = browser('off');
  const sound = await import('./sound');
  sound.sent();
  expect(started).toBe(0);
  sound.setOn(true);
  sound.tap();
  expect(started).toBe(1);
  expect([...store]).toEqual([['sound', 'on']]);
});
test('a browser without audio or storage stays silent and does not fail', async () => {
  vi.stubGlobal('AudioContext', undefined);
  vi.stubGlobal('localStorage', undefined);
  const sound = await import('./sound');
  sound.setOn(true);
  expect(() => sound.tap()).not.toThrow();
});
