import { expect } from 'vitest';

const quantile = (times: number[], share: number) =>
  times.toSorted((a, b) => a - b)[Math.floor((times.length - 1) * share)] ?? NaN;

/** With at least 40 times of each kind, chance alone moves these values by about 25 ms. */
const toleranceMs = 120;

/** Compares the lower quarter, the median and the upper quarter, which one odd request cannot move. */
export function expectSameTimes(times: Record<string, number[]>) {
  const medians = Object.entries(times).map(
    ([kind, all]) => `${kind} ${Math.round(quantile(all, 0.5))}`,
  );
  console.log(`Median sign-up times in ms: ${medians.join(', ')}`);
  for (const share of [0.25, 0.5, 0.75]) {
    const values = Object.entries(times).map(([kind, all]) => [
      kind,
      Math.round(quantile(all, share)),
    ]);
    const numbers = values.map(([, ms]) => Number(ms));
    expect(
      Math.max(...numbers) - Math.min(...numbers),
      `${share * 100}% of the answers within: ${values.map((v) => v.join(' ')).join(', ')} ms`,
    ).toBeLessThan(toleranceMs);
  }
}
