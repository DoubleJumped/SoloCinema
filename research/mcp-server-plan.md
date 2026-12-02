# MCP server for SoloCinema: plan

Status: idea, not started (written 2026-12-02). Pick this up from here.

## The idea

Let people ask Claude or ChatGPT about Regina showtimes in plain English and get answers from SoloCinema's live data, without opening the board.

- "What's the emptiest showing of *Dune* tonight after 7?"
- "Anything at the IMAX this weekend with almost nobody booked?"
- "Which theatre is usually quietest on Tuesday nights?"
- "Has the 9:40 showing of X filled up since this morning?"

Why now: it's a small, real AI feature on data people already use, and it's the same thing Distru (and plenty of other AI product roles) are building, an MCP connection from AI assistants to a system's data. A PRD-style README for it doubles as a portfolio piece.

## Tools (read-only)

| Tool | Returns | Data needed |
|---|---|---|
| `find_quiet_screenings` | showings for a date or time window, quietest first; filters for film, chain, theatre, max seats taken | the existing `solocinema_screenings` view |
| `list_films` | what's playing, where, and on which days | the existing view |
| `screening_detail` | one showing's seat count, capacity if known, last checked time, and whether the count is inferred or unknown | the existing view |
| `occupancy_history` | how one showing filled up over the day | **new**: snapshots are pruned to the last few hours (`prune_seat_snapshots`, default 6 hours), and anon can only read the view |
| `quiet_patterns` | which theatres, days and times tend to be emptiest | **new**: needs a daily rollup kept long term |

Start with the first three. They need no schema change. The last two need a migration (below).

## How it's built

- One route in the existing Next.js app on Vercel, e.g. `app/api/mcp/route.ts`, using the MCP TypeScript SDK over Streamable HTTP (Vercel's `mcp-handler` package wraps this for Next.js).
- It reads Supabase the same way `lib/solocinema/data.ts` does: the anon key, through the read-only `solocinema_screenings` view. No service-role key in the web app, no write path.
- Reuse `lib/solocinema/filters.ts`, `sort.ts` and `time.ts` so the MCP answers and the board always agree.
- Times in America/Regina (no DST), and the tool descriptions say so.

## Honesty rules (same as the board)

- Every seat count comes back labelled `inferred` or `unknown`, with its last-checked time. The tool descriptions tell the model to pass that on.
- When a source is down (Atom/Landmark challenge, IMAX calendar 5xx), the tool returns "unavailable" for that theatre. It doesn't drop the theatre silently or guess.
- The AI never generates data. It only reads and ranks what the collector stored.
- Out of scope: buying tickets, choosing seats, anything outside Regina.

## Phase 2: history

- Usage history already exists: `page_view_daily` (migration 0007, 2026-12-02) keeps daily views and visitors for SoloCinema and gwatson.ca. Use it for the README's usage line, and maybe a `usage` tool.

- Migration 0007: a `screening_daily_rollup` table (date, theatre, film, start time, final inferred seats taken, peak) filled by the collector before pruning, plus a definer-rights view that anon can read.
- Then `occupancy_history` (same-day snapshots, before pruning) and `quiet_patterns` (the rollup).
- Check Supabase free-tier storage first. One rollup row per screening per day is small.

## Open questions

- Public URL for anyone, or only for Graeme? Public is better for the portfolio, and the data is already public on the board. If public, add basic rate limiting (Vercel's or a simple per-IP limit) so a busy client can't run up Supabase reads.
- Name: `solocinema` as the connector name.
- Does ChatGPT's connector flow need OAuth for a public, no-auth server? Test it in both Claude and ChatGPT.

## Definition of done

- The README section reads like a short PRD: problem, who it's for, what the AI does versus what stays fixed, what it won't answer, how to add it in Claude and ChatGPT.
- Tests for the tool handlers against the sample data (`lib/solocinema/sample.ts`), in `npm test`.
- Added as a connector in Claude and in ChatGPT and asked the four example questions above. Save a short screen recording for interviews.
- Link it from the GitHub profile README (DoubleJumped/DoubleJumped).
