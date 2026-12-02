// First-party page view counter shared by SoloCinema and gwatson.ca.
// Browsers send a beacon to /api/pv; the route turns it into one call to the
// record_page_view() Supabase function (migration 0007), which keeps daily
// totals with no IPs, user agents or cookies.

export type PageViewSite = "solocinema" | "gwatson";

export type PageView = {
  site: PageViewSite;
  path: string;
  referrerHost: string;
  newVisitor: boolean;
};

// The site is taken from the request's Origin, never from the body, so one
// site can't post views for the other.
const ORIGIN_SITES: Record<string, PageViewSite> = {
  "https://solocinema.vercel.app": "solocinema",
  "https://gwatson.ca": "gwatson",
  "https://www.gwatson.ca": "gwatson"
};

const OWN_HOSTS: Record<PageViewSite, string[]> = {
  solocinema: ["solocinema.vercel.app"],
  gwatson: ["gwatson.ca", "www.gwatson.ca"]
};

const BOT_UA = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python|go-http|java\/|axios|node-fetch/i;

export function allowedOrigin(origin: string | null): string | null {
  return origin && origin in ORIGIN_SITES ? origin : null;
}

export function parsePageView(
  origin: string | null,
  userAgent: string | null,
  body: string
): PageView | null {
  const site = origin ? ORIGIN_SITES[origin] : undefined;
  if (!site) return null;
  if (!userAgent || BOT_UA.test(userAgent)) return null;

  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const { path, ref, nv } = data as Record<string, unknown>;
  if (typeof path !== "string" || !path.startsWith("/")) return null;

  return {
    site,
    path: normalizePath(path),
    referrerHost: referrerHost(typeof ref === "string" ? ref : "", site),
    newVisitor: nv === true
  };
}

function normalizePath(path: string): string {
  // Drop query strings and fragments so URLs with tokens or filters don't
  // become separate rows, and trim a trailing slash.
  const clean = path.split(/[?#]/)[0].slice(0, 200);
  return clean.length > 1 ? clean.replace(/\/+$/, "") || "/" : "/";
}

function referrerHost(ref: string, site: PageViewSite): string {
  if (!ref) return "";
  try {
    const host = new URL(ref).hostname.toLowerCase().replace(/^www\./, "");
    if (OWN_HOSTS[site].some((own) => own.replace(/^www\./, "") === host)) return "";
    return host.slice(0, 100);
  } catch {
    return "";
  }
}
