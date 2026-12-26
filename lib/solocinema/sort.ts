import type { ScreeningView } from "./types.ts";

const UNDER_FIVE_LIMIT = 5;

export function isUnderFive(screening: ScreeningView) {
  return (
    screening.seatStatus === "available" &&
    screening.inferredOccupied !== null &&
    screening.inferredOccupied < UNDER_FIVE_LIMIT
  );
}

export function sortScreeningsByTime(screenings: readonly ScreeningView[]) {
  return [...screenings].sort((left, right) => {
    const starts = Date.parse(left.startsAt) - Date.parse(right.startsAt);
    if (starts !== 0) {
      return starts;
    }
    const theater = left.theaterName.localeCompare(right.theaterName);
    if (theater !== 0) {
      return theater;
    }
    return left.movieTitle.localeCompare(right.movieTitle);
  });
}

export function filterScreenings(
  screenings: readonly ScreeningView[],
  options: { showAll: boolean }
) {
  return options.showAll ? [...screenings] : screenings.filter(isUnderFive);
}

/**
 * Chains whose showings the under-5 view hides because their seat source is
 * down ("unavailable"), not because seats have sold. Showings that simply
 * haven't been checked yet are "unknown" and don't count.
 */
export function chainsWithoutSeatCounts(
  screenings: readonly ScreeningView[]
): ScreeningView["chain"][] {
  const down = new Set<ScreeningView["chain"]>();
  for (const screening of screenings) {
    if (screening.seatStatus === "unavailable") {
      down.add(screening.chain);
    }
  }
  return [...down].sort();
}

const COUNTS_AGED_AFTER_MINUTES = 45;

/**
 * Chains whose newest seat count is several collection runs old, with the time
 * of that count. Happens to Landmark while Atom blocks most runs: the last
 * real counts stay up, so the board has to say how old they are.
 */
export function chainsWithAgedCounts(
  screenings: readonly ScreeningView[],
  now = new Date()
): { chain: ScreeningView["chain"]; checkedAt: string }[] {
  const byChain = new Map<ScreeningView["chain"], ScreeningView[]>();
  for (const screening of screenings) {
    if (screening.seatStatus === "available") {
      byChain.set(screening.chain, [
        ...(byChain.get(screening.chain) ?? []),
        screening
      ]);
    }
  }
  return [...byChain]
    .map(([chain, items]) => ({ chain, checkedAt: getNewestCheck(items)! }))
    .filter(
      ({ checkedAt }) =>
        now.getTime() - Date.parse(checkedAt) >
        COUNTS_AGED_AFTER_MINUTES * 60 * 1000
    )
    .sort((left, right) => left.chain.localeCompare(right.chain));
}

export function getNewestCheck(screenings: readonly ScreeningView[]) {
  let newest: string | null = null;
  for (const screening of screenings) {
    if (!newest || Date.parse(screening.lastCheckedAt) > Date.parse(newest)) {
      newest = screening.lastCheckedAt;
    }
  }
  return newest;
}
