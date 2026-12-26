import type { ScreeningSummary, ScreeningView } from "./types.ts";

const UNDER_FIVE_LIMIT = 5;
const STALE_AFTER_MINUTES = 90;

export function isUnderFive(screening: ScreeningView) {
  return (
    screening.seatStatus === "available" &&
    screening.inferredOccupied !== null &&
    screening.inferredOccupied < UNDER_FIVE_LIMIT
  );
}

export function isStale(screening: ScreeningView, now = new Date()) {
  const checked = new Date(screening.lastCheckedAt).getTime();
  return now.getTime() - checked > STALE_AFTER_MINUTES * 60 * 1000;
}

export function sortScreenings(
  screenings: readonly ScreeningView[],
  now = new Date()
) {
  return [...screenings].sort((left, right) => {
    const leftUnderFive = isUnderFive(left) ? 0 : 1;
    const rightUnderFive = isUnderFive(right) ? 0 : 1;
    if (leftUnderFive !== rightUnderFive) {
      return leftUnderFive - rightUnderFive;
    }

    const leftStale = isStale(left, now) ? 1 : 0;
    const rightStale = isStale(right, now) ? 1 : 0;
    if (leftStale !== rightStale) {
      return leftStale - rightStale;
    }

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

export function getScreeningSummary(
  screenings: readonly ScreeningView[],
  now = new Date()
): ScreeningSummary {
  return {
    total: screenings.length,
    underFive: screenings.filter(isUnderFive).length,
    unknown: screenings.filter((screening) => screening.inferredOccupied === null)
      .length,
    stale: screenings.filter((screening) => isStale(screening, now)).length
  };
}
