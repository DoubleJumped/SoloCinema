-- 0007: first-party page view counter for SoloCinema and gwatson.ca.
--
-- Vercel Web Analytics on Hobby keeps 30 days and can't be exported, so this
-- keeps daily totals forever. One row per day, site, path and referring host.
-- No IP addresses, user agents or cookies are stored. "visitors" counts the
-- first view of the day from a browser (a localStorage flag on the client),
-- so it's an approximation of daily unique visitors.
--
-- Writes go only through record_page_view(), which the web app's /api/pv
-- route calls with the anon key. anon can't read or change the table directly.

create table if not exists public.page_view_daily (
  day date not null,
  site text not null,
  path text not null,
  referrer_host text not null default '',
  views integer not null default 0,
  visitors integer not null default 0,
  primary key (day, site, path, referrer_host)
);

alter table public.page_view_daily enable row level security;
revoke all on table public.page_view_daily from anon, authenticated;

create or replace function public.record_page_view(
  p_site text,
  p_path text,
  p_referrer_host text default '',
  p_new_visitor boolean default false
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_path text := left(coalesce(nullif(p_path, ''), '/'), 200);
  v_ref text := left(lower(coalesce(p_referrer_host, '')), 100);
begin
  if p_site not in ('solocinema', 'gwatson') then
    raise exception 'unknown site';
  end if;
  insert into public.page_view_daily as d (day, site, path, referrer_host, views, visitors)
  values ((now() at time zone 'America/Regina')::date, p_site, v_path, v_ref, 1,
          case when p_new_visitor then 1 else 0 end)
  on conflict (day, site, path, referrer_host) do update
    set views = d.views + 1,
        visitors = d.visitors + excluded.visitors;
end;
$$;

revoke all on function public.record_page_view(text, text, text, boolean) from public;
grant execute on function public.record_page_view(text, text, text, boolean) to anon, service_role;
