import { sampleScreenings } from "./sample.ts";
import type { Confidence, ScreeningView, SeatStatus } from "./types.ts";

type SupabaseScreeningRow = {
  showing_id: string;
  movie_title: string;
  theater_name: string;
  chain: string;
  starts_at: string;
  format: string | null;
  ticket_url: string;
  inferred_occupied: number | null;
  available_seats: number | null;
  total_sellable_seats: number | null;
  raw_status: string | null;
  confidence: string | null;
  checked_at: string | null;
};

// "sample" only when Supabase isn't configured (local dev). A configured
// deployment that can't reach Supabase says so rather than passing the
// made-up sample screenings off as real showtimes.
export type ShowingsResult = {
  screenings: ScreeningView[];
  source: "live" | "sample" | "unavailable";
};

const SUPABASE_TIMEOUT_MS = 8000;
// Supabase returns at most this many rows per request, without an error, so
// the board has to page or its latest dates silently go missing.
const PAGE_SIZE = 1000;

export async function getSoloCinemaShowings(): Promise<ShowingsResult> {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return { screenings: sampleScreenings, source: "sample" };
  }

  try {
    const signal = AbortSignal.timeout(SUPABASE_TIMEOUT_MS);
    // Keyed by id: cached pages can be a minute apart, so a showing dropping
    // off the front could otherwise appear on two of them.
    const rows = new Map<string, SupabaseScreeningRow>();
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/solocinema_screenings?select=*` +
          `&order=starts_at.asc,showing_id.asc&limit=${PAGE_SIZE}&offset=${offset}`,
        {
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`
          },
          // The collector only writes every 15 minutes, so serve a cached response
          // for up to a minute instead of hitting Supabase on every page view.
          // (An explicit revalidate overrides the page's force-dynamic default.)
          next: { revalidate: 60 },
          signal
        }
      );
      if (!response.ok) {
        console.error(`solocinema_screenings: HTTP ${response.status}`);
        return { screenings: [], source: "unavailable" };
      }
      const page = (await response.json()) as SupabaseScreeningRow[];
      for (const row of page) {
        rows.set(row.showing_id, row);
      }
      if (page.length < PAGE_SIZE) {
        break;
      }
    }
    return { screenings: [...rows.values()].map(mapSupabaseRow), source: "live" };
  } catch (error) {
    console.error("solocinema_screenings:", error);
    return { screenings: [], source: "unavailable" };
  }
}

function mapSupabaseRow(row: SupabaseScreeningRow): ScreeningView {
  return {
    id: row.showing_id,
    movieTitle: row.movie_title,
    theaterName: row.theater_name,
    chain: normalizeChain(row.chain, row.theater_name),
    startsAt: row.starts_at,
    format: row.format,
    ticketUrl: row.ticket_url,
    inferredOccupied: row.inferred_occupied,
    availableSeats: row.available_seats,
    totalSellableSeats: row.total_sellable_seats,
    seatStatus: normalizeSeatStatus(row.raw_status),
    confidence: normalizeConfidence(row.confidence),
    lastCheckedAt: row.checked_at ?? row.starts_at
  };
}

function normalizeChain(
  chain: string,
  theaterName: string
): ScreeningView["chain"] {
  // The Normanview Cineplex is known locally as "the Galaxy"; surface it as its
  // own chain even though the collector stores it under Cineplex.
  if (/normanview/i.test(theaterName)) {
    return "Galaxy";
  }
  // The Kramer IMAX is stored under the generic "Other" chain; surface it as
  // its own chain by theatre name, same as the Galaxy.
  if (/imax/i.test(theaterName)) {
    return "IMAX";
  }
  if (chain === "Landmark") {
    return "Landmark";
  }
  return "Cineplex";
}

function normalizeSeatStatus(status: string | null): SeatStatus {
  if (
    status === "available" ||
    status === "unknown" ||
    status === "failed" ||
    status === "unavailable"
  ) {
    return status;
  }
  return "unknown";
}

function normalizeConfidence(confidence: string | null): Confidence {
  if (
    confidence === "high" ||
    confidence === "medium" ||
    confidence === "low"
  ) {
    return confidence;
  }
  return "low";
}
