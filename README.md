# SoloCinema

Find the emptiest movie screenings in Regina.

SoloCinema tracks showtimes at Regina's Cineplex, Landmark and Kramer IMAX
theatres, infers how many
seats are taken from each showing's public seat map, and lists everything on a
split-flap departures board sorted so the quietest screenings come first.

**Live at [solocinema.vercel.app](https://solocinema.vercel.app)**

## How it works

- **Web app** — a Next.js page (`app/solocinema/`) hosted on Vercel. It reads
  screenings from Supabase, and falls back to bundled sample data when no
  database is configured.
- **Collector** — a Python CLI (`collector/`) that runs as a GitHub Actions
  workflow (`.github/workflows/collect.yml`) every 15 minutes during movie
  hours. Supabase pg_cron dispatches it, because GitHub's own schedule dropped
  most runs (`supabase/migrations/0006_dispatch_collector_from_pg_cron.sql`).
  It discovers showtimes, counts seats from public seat maps, and writes
  snapshots to Supabase.
- **Database** — Supabase Postgres (`supabase/schema.sql`). The browser reads
  through a public view with the anon key; only the collector writes, using
  the service-role key.

Seat data comes from three sources:

- **Landmark** — showtimes and reserved-seat maps via Atom Tickets, Landmark's
  official ticketing partner. Atom serves separate seat-map fragments per price
  area; the parser merges them by physical seat id so a seat is never counted
  twice. Atom answers most runs with a bot challenge, which the collector does
  not try to get past. It keeps the last real count for up to 6 hours, and the
  board says how old it is.
- **Cineplex** — the same public showtimes and seat-layout/availability APIs
  the Cineplex website uses, in read-only preview mode.
- **Kramer IMAX** — the Saskatchewan Science Centre's Vantix ATMS ticketing
  site publishes per-showtime remaining counts, and reserved-seating shows
  expose a per-seat SVG chart. See `docs/imax-research.md` for the full
  reverse-engineering notes.

Occupancy is *inferred* from public reserved-seating maps, not official sales
data, and the UI labels it that way (`4 inferred`, `unknown`) alongside a
last-checked time.

## Development

Frontend:

```bash
npm install
npm run dev        # http://localhost:3000/solocinema
npm test
npm run typecheck
```

Without Supabase credentials the page renders seeded sample data, so the app
and its tests run fully offline.

Collector:

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[collector]"
python -m unittest discover -s collector/tests
```

Useful commands — discovery and probes never write anywhere:

```bash
# discover current showtimes
python -m collector.solocinema_collector.cli discover-landmark-atom
python -m collector.solocinema_collector.cli discover-cineplex
python -m collector.solocinema_collector.cli discover-imax

# probe a single seat map
python -m collector.solocinema_collector.cli probe-cineplex-seatmap \
  --location-id 4108 --vista-session-id <session-id>
python -m collector.solocinema_collector.cli probe-imax-seatmap --sch <schedule-id>

# full collection run into local SQLite
python -m collector.solocinema_collector.cli run-all \
  --database-url sqlite:///tmp/solocinema.sqlite
```

## Configuration

Copy `.env.example` to `.env.local` for the app, or `.env` for the collector.

| Variable | Used by | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | app + collector | Supabase project URL |
| `SUPABASE_ANON_KEY` | app | read-only browser key |
| `SUPABASE_SERVICE_ROLE_KEY` | collector | write access — GitHub Actions secret only, never the browser |
| `CINEPLEX_SUBSCRIPTION_KEY` | collector | Cineplex's public web-client API key |
| `IMAX_SEATS_API_KEY` | collector | optional override; normally self-discovered from the public ticketing page |
| `DATABASE_URL` | collector | e.g. `sqlite:///tmp/solocinema.sqlite` for local runs |

## Deployment

1. Create a Supabase project and run `supabase/schema.sql` in the SQL editor.
2. Deploy the app to Vercel with `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
3. Add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
   `CINEPLEX_SUBSCRIPTION_KEY` as GitHub Actions secrets for `collect.yml`.
4. Apply the migrations in `supabase/migrations/`, including 0006, which
   schedules the collector from pg_cron (it needs a GitHub token in Vault).

## Page view counter

Vercel Web Analytics on Hobby keeps 30 days, so SoloCinema also keeps its own
daily totals forever, for itself and for gwatson.ca. Each page sends one
beacon to `/api/pv` (`app/page-view-beacon.tsx`, and an inline script in the
gwatson.ca layout), which calls `record_page_view()` from migration 0007. The
site comes from the request's Origin, bots are dropped, and no IPs, user
agents or cookies are stored. `visitors` counts a browser's first view of the
day (a localStorage flag), so it's approximate.

Read the counts in the Supabase SQL editor (anon can't read the table):

```sql
select date_trunc('week', day)::date as week, site,
       sum(views) as views, sum(visitors) as visitors
from page_view_daily group by 1, 2 order by 1 desc, 2;
```
