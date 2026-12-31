import { expect } from 'vitest';

const quantile = (times: number[], share: number) =>
  times.toSorted((a, b) => a - b)[Math.floor((times.length - 1) * share)] ?? NaN;

const toleranceMs = 120;

/**
 * Compares the lower quarter, the median and the upper quarter of every two kinds. Each round is one
 * burst. If this computer stalls, that moves some values of one burst by any amount, but a real
 * difference is there in every burst. So the median of the rounds' differences must be small.
 */
export function expectSameTimes(rounds: Record<string, number[]>[]) {
  const kinds = Object.keys(rounds[0] ?? {});
  for (const share of [0.25, 0.5, 0.75]) {
    for (const [i, one] of kinds.entries()) {
      for (const other of kinds.slice(i + 1)) {
        const differences = rounds.map((times) =>
          Math.round(quantile(times[one] ?? [], share) - quantile(times[other] ?? [], share)),
        );
        expect(
          Math.abs(quantile(differences, 0.5)),
          `${share * 100}% of the answers, ${one} minus ${other}, each round: ${differences.join(', ')} ms`,
        ).toBeLessThan(toleranceMs);
      }
    }
  }
}
