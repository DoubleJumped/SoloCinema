from __future__ import annotations

import tempfile
import unittest
from dataclasses import replace
from datetime import UTC, datetime
from email.message import Message
from pathlib import Path
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError, URLError

from collector.solocinema_collector import http_retry
from collector.solocinema_collector import imax as imax_module
from collector.solocinema_collector.imax import (
    ImaxItem,
    ImaxShowing,
    KRAMER_AUDITORIUM_CAPACITY,
    parse_imax_calendar,
    parse_imax_items,
    parse_imax_seat_svg,
    result_from_remaining,
    write_imax_showings,
    _API_KEY,
)
from collector.solocinema_collector.storage import SQLiteRepository
from collector.solocinema_collector.url_guard import require_allowed_url


FIXTURES = Path(__file__).parents[1] / "fixtures"


class ImaxParsingTests(unittest.TestCase):
    def test_parses_items_from_listing_page(self) -> None:
        html = (FIXTURES / "imax_listing.html").read_text(encoding="utf-8")

        items = parse_imax_items(html)

        self.assertEqual(
            items,
            [
                ImaxItem(item_id="3701", title="Call of the Dolphins 2D"),
                ImaxItem(item_id="3702", title="Call of the Dolphins 3D"),
                ImaxItem(item_id="3608", title="The Odyssey: The IMAX 70mm Experience"),
            ],
        )

    def test_ignores_cart_heading(self) -> None:
        html = '<h2>Your Order</h2><a href="/DateSelection.aspx?item=9">x</a>'
        self.assertEqual(parse_imax_items(html), [])

    def test_parses_calendar_showtimes_with_remaining_counts(self) -> None:
        html = (FIXTURES / "imax_calendar_all.html").read_text(encoding="utf-8")
        item = ImaxItem(item_id="3608", title="The Odyssey: The IMAX 70mm Experience")

        showings = parse_imax_calendar(html, item)

        self.assertEqual(len(showings), 3)
        sold_out = showings[0]
        self.assertEqual(sold_out.schedule_id, "203853")
        self.assertEqual(sold_out.remaining, 0)
        self.assertEqual(sold_out.source_id, "kramer-imax-atms-203853")
        self.assertEqual(
            sold_out.ticket_url,
            "https://tickets.sasksciencecentre.com/Selection.aspx?sch=203853",
        )
        # 3:00 PM Regina (UTC-6, no DST) == 21:00 UTC
        self.assertEqual(sold_out.starts_at, datetime(2026, 7, 19, 21, 0, tzinfo=UTC))

        matinee = showings[1]
        self.assertEqual(matinee.remaining, 145)
        self.assertEqual(matinee.starts_at, datetime(2026, 7, 20, 17, 45, tzinfo=UTC))

        # Third listing has no "N Remaining" text.
        self.assertIsNone(showings[2].remaining)

    def test_counts_locked_seats_in_svg(self) -> None:
        svg = (FIXTURES / "imax_seatmap.svg").read_text(encoding="utf-8")

        result = parse_imax_seat_svg(svg)

        # 5 seats, 3 carry the bare `locked` attribute. The word "locked"
        # inside a message="..." popover must not count.
        self.assertEqual(result.total_sellable_seats, 5)
        self.assertEqual(result.inferred_occupied, 3)
        self.assertEqual(result.available_seats, 2)
        self.assertEqual(result.raw_status, "available")
        self.assertEqual(result.confidence, "medium")

    def test_empty_svg_reports_unknown(self) -> None:
        result = parse_imax_seat_svg("<svg></svg>")
        self.assertEqual(result.raw_status, "unknown")
        self.assertIsNone(result.inferred_occupied)

    def test_remaining_fallback_infers_against_capacity(self) -> None:
        result = result_from_remaining(145)
        self.assertEqual(result.inferred_occupied, KRAMER_AUDITORIUM_CAPACITY - 145)
        self.assertEqual(result.available_seats, 145)
        self.assertEqual(result.total_sellable_seats, KRAMER_AUDITORIUM_CAPACITY)
        self.assertEqual(result.confidence, "low")

    def test_remaining_fallback_without_count_is_unknown(self) -> None:
        result = result_from_remaining(None)
        self.assertEqual(result.raw_status, "unknown")
        self.assertIsNone(result.inferred_occupied)

    def test_api_key_scrape_pattern(self) -> None:
        html = 'let options = { id: 203852, apiKey: "key-ssc-8001482daac3efd0464d67b3", containerId: "chart" }'
        match = _API_KEY.search(html)
        self.assertIsNotNone(match)
        self.assertEqual(match.group(1), "key-ssc-8001482daac3efd0464d67b3")

    def test_url_guard_allows_imax_hosts(self) -> None:
        require_allowed_url("https://tickets.sasksciencecentre.com/default.aspx?tagid=18")
        require_allowed_url(
            "https://seats-api.ticketclick.com/api/seatingcharts/svg/organization/k/atmsSchedule/1"
        )
        with self.assertRaises(ValueError):
            require_allowed_url("https://evil.example.com/")


class ImaxWriteTests(unittest.TestCase):
    def test_writes_showings_with_calendar_snapshots(self) -> None:
        showing = ImaxShowing(
            movie_title="The Odyssey: The IMAX 70mm Experience",
            starts_at=datetime(2026, 7, 20, 17, 45, tzinfo=UTC),
            ticket_url="https://tickets.sasksciencecentre.com/Selection.aspx?sch=204086",
            source_id="kramer-imax-atms-204086",
            schedule_id="204086",
            item_id="3608",
            remaining=145,
        )
        with tempfile.TemporaryDirectory() as tmp:
            database_url = f"sqlite:///{tmp}/imax.sqlite"
            repository = SQLiteRepository(database_url)
            repository.init_schema()

            summary = write_imax_showings(
                repository,
                [showing],
                database_url=database_url,
                probe_seats=False,
            )

            self.assertEqual(summary.status, "success")
            self.assertEqual(summary.checked, 1)
            self.assertEqual(summary.failed, 0)
            rows = [dict(row) for row in repository.list_screenings()]
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["theater_name"], "Kramer IMAX Theatre")
            self.assertEqual(rows[0]["raw_status"], "available")
            self.assertEqual(
                rows[0]["inferred_occupied"], KRAMER_AUDITORIUM_CAPACITY - 145
            )


def _imax_showing(schedule_id: str = "204086") -> ImaxShowing:
    return ImaxShowing(
        movie_title="The Odyssey: The IMAX 70mm Experience",
        starts_at=datetime(2026, 7, 20, 17, 45, tzinfo=UTC),
        ticket_url=f"https://tickets.sasksciencecentre.com/Selection.aspx?sch={schedule_id}",
        source_id=f"kramer-imax-atms-{schedule_id}",
        schedule_id=schedule_id,
        item_id="3608",
        remaining=145,
    )


def _http_error(code: int) -> HTTPError:
    return HTTPError("https://seats-api.ticketclick.com/x", code, "err", Message(), None)


class ImaxRequestRetryTests(unittest.TestCase):
    """Discovery walks one Calendar.aspx per movie with nothing behind it."""

    def setUp(self) -> None:
        imax_module.IMAX_RETRY_BUDGET.reset()
        self.addCleanup(imax_module.IMAX_RETRY_BUDGET.reset)
        sleep_patch = patch.object(http_retry.time, "sleep")
        self.sleep = sleep_patch.start()
        self.addCleanup(sleep_patch.stop)

    @staticmethod
    def _ok_response(body: str) -> MagicMock:
        response = MagicMock()
        response.headers.get_content_charset.return_value = "utf-8"
        response.read.return_value = body.encode()
        response.__enter__ = lambda self: self
        response.__exit__ = lambda self, *args: False
        return response

    def test_survives_a_transient_gateway_error(self) -> None:
        with patch.object(
            imax_module,
            "urlopen",
            side_effect=[_http_error(503), self._ok_response("<html>ok</html>")],
        ) as urlopen:
            body = imax_module._open_text(
                "https://tickets.sasksciencecentre.com/default.aspx?tagid=18"
            )

        self.assertEqual(body, "<html>ok</html>")
        self.assertEqual(urlopen.call_count, 2)


class ImaxCalendarOutageTests(unittest.TestCase):
    """The 2026-10-15 outage: listing up, every Calendar.aspx a 500."""

    def setUp(self) -> None:
        self.listing = (FIXTURES / "imax_listing.html").read_text(encoding="utf-8")
        self.calendar = (FIXTURES / "imax_calendar_all.html").read_text(encoding="utf-8")
        self.items = parse_imax_items(self.listing)
        self.assertGreater(len(self.items), 1)

    def _discover(self, calendar_for):
        delays_seen = []

        def fake_open(url, delays=()):
            if "Calendar.aspx" not in url:
                return self.listing
            delays_seen.append(delays)
            return calendar_for(url)

        with patch.object(imax_module, "_open_text", side_effect=fake_open):
            result = imax_module._discover_imax_showings()
        return result, delays_seen

    def test_server_errors_skip_the_film_instead_of_raising(self) -> None:
        def calendar_for(url):
            raise _http_error(500)

        (showings, unavailable), delays_seen = self._discover(calendar_for)

        self.assertEqual(showings, [])
        self.assertEqual(unavailable, [item.title for item in self.items])
        # Only the first calendar outwaits retries; the rest get one attempt.
        self.assertEqual(delays_seen[0], imax_module.DISCOVERY_RETRY_DELAYS_SECONDS)
        self.assertTrue(all(delays == () for delays in delays_seen[1:]))

    def test_other_films_still_collect_when_one_calendar_errors(self) -> None:
        first = self.items[0].item_id

        def calendar_for(url):
            if f"item={first}&" in url:
                raise _http_error(503)
            return self.calendar

        (showings, unavailable), _ = self._discover(calendar_for)

        self.assertEqual(unavailable, [self.items[0].title])
        self.assertTrue(showings)

    def test_client_errors_still_raise(self) -> None:
        def calendar_for(url):
            raise _http_error(404)

        with self.assertRaises(HTTPError):
            self._discover(calendar_for)

    def test_calendar_timeouts_skip_the_film_too(self) -> None:
        """The 2026-12-09 outage: the server stopped answering at all."""
        def calendar_for(url):
            raise URLError(TimeoutError("timed out"))

        (showings, unavailable), _ = self._discover(calendar_for)

        self.assertEqual(showings, [])
        self.assertEqual(unavailable, [item.title for item in self.items])

    def test_unreachable_listing_reports_an_outage_instead_of_raising(self) -> None:
        with patch.object(
            imax_module, "_discover_imax_showings", side_effect=URLError("timed out")
        ), patch.object(imax_module, "repository_from_url") as repo_from_url, patch.object(
            imax_module, "record_failed_run"
        ) as record_failed:
            summary = imax_module.run_imax_collection("sqlite:///unused.sqlite")

        self.assertTrue(summary.listing_unavailable)
        self.assertEqual(summary.discovered, 0)
        record_failed.assert_called_once_with(repo_from_url.return_value, "Other")

    def test_listing_client_error_still_raises(self) -> None:
        with patch.object(
            imax_module, "_discover_imax_showings", side_effect=_http_error(404)
        ), patch.object(imax_module, "repository_from_url"), patch.object(
            imax_module, "record_failed_run"
        ):
            with self.assertRaises(HTTPError):
                imax_module.run_imax_collection("sqlite:///unused.sqlite")


class ImaxSeatsKeyRediscoveryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.database_url = f"sqlite:///{self.tmp.name}/imax.sqlite"
        self.repository = SQLiteRepository(self.database_url)
        self.repository.init_schema()

    def _write(self, showings: list[ImaxShowing]):
        return write_imax_showings(
            self.repository,
            showings,
            database_url=self.database_url,
            probe_seats=True,
            probe_days=3650,
            now=datetime(2026, 7, 20, 12, 0, tzinfo=UTC),
        )

    def test_rejected_key_is_rediscovered_and_the_probe_retried(self) -> None:
        parsed = parse_imax_seat_svg('<circle class="seat" />')
        probe_calls: list[str | None] = []

        def probe(schedule_id: str, api_key: str | None = None):
            probe_calls.append(api_key)
            if api_key != "key-fresh":
                raise _http_error(401)
            return parsed

        with patch.object(imax_module, "probe_imax_seat_map", side_effect=probe), patch.object(
            imax_module, "resolve_seats_api_key", return_value="key-stale"
        ), patch.object(
            imax_module, "discover_seats_api_key", return_value="key-fresh"
        ) as discover:
            summary = self._write([_imax_showing()])

        self.assertEqual(summary.failed, 0)
        self.assertEqual(summary.status, "success")
        self.assertEqual(probe_calls, ["key-stale", "key-fresh"])
        self.assertEqual(discover.call_count, 1)

    def test_rediscovery_is_attempted_only_once_per_run(self) -> None:
        def probe(schedule_id: str, api_key: str | None = None):
            raise _http_error(403)

        with patch.object(imax_module, "probe_imax_seat_map", side_effect=probe), patch.object(
            imax_module, "resolve_seats_api_key", return_value="key-stale"
        ), patch.object(
            imax_module, "discover_seats_api_key", return_value="key-fresh"
        ) as discover:
            summary = self._write([_imax_showing("1"), _imax_showing("2"), _imax_showing("3")])

        self.assertEqual(summary.failed, 3)
        self.assertEqual(discover.call_count, 1)

    def test_a_rediscovered_key_identical_to_the_current_one_is_not_retried(self) -> None:
        probe_calls: list[str | None] = []

        def probe(schedule_id: str, api_key: str | None = None):
            probe_calls.append(api_key)
            raise _http_error(401)

        with patch.object(imax_module, "probe_imax_seat_map", side_effect=probe), patch.object(
            imax_module, "resolve_seats_api_key", return_value="key-stale"
        ), patch.object(imax_module, "discover_seats_api_key", return_value="key-stale"):
            summary = self._write([_imax_showing()])

        self.assertEqual(summary.failed, 1)
        self.assertEqual(probe_calls, ["key-stale"])

    def test_other_probe_errors_do_not_trigger_rediscovery(self) -> None:
        with patch.object(
            imax_module, "probe_imax_seat_map", side_effect=_http_error(500)
        ), patch.object(
            imax_module, "resolve_seats_api_key", return_value="key-stale"
        ), patch.object(
            imax_module, "discover_seats_api_key", return_value="key-fresh"
        ) as discover:
            self._write([_imax_showing()])

        discover.assert_not_called()

    def test_seats_api_outage_falls_back_to_the_calendar_count(self) -> None:
        """The 2026-12-10 outage: seats API 503 on every probe, calendar up."""
        with patch.object(
            imax_module, "probe_imax_seat_map", side_effect=_http_error(503)
        ) as probe, patch.object(
            imax_module, "resolve_seats_api_key", return_value="key-stale"
        ):
            summary = self._write(
                [
                    replace(_imax_showing(str(n)), starts_at=datetime(2026, 7, 20, 17 + n, tzinfo=UTC))
                    for n in (1, 2, 3)
                ]
            )

        self.assertEqual(summary.failed, 0)
        self.assertEqual(summary.status, "success")
        self.assertEqual(summary.seat_map_unavailable, 3)
        # Once it's down, the rest of the run doesn't wait on it again.
        self.assertEqual(probe.call_count, 1)
        with self.repository.connect() as connection:
            snapshot = connection.execute(
                "select available_seats, confidence from seat_snapshots limit 1"
            ).fetchone()
        self.assertEqual(tuple(snapshot), (145, "low"))

    def test_seats_api_timeout_also_falls_back(self) -> None:
        with patch.object(
            imax_module, "probe_imax_seat_map", side_effect=TimeoutError("timed out")
        ), patch.object(imax_module, "resolve_seats_api_key", return_value="key-stale"):
            summary = self._write([_imax_showing()])

        self.assertEqual(summary.failed, 0)
        self.assertEqual(summary.seat_map_unavailable, 1)


if __name__ == "__main__":
    unittest.main()
