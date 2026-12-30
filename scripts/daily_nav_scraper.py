#!/usr/bin/env python3
"""
Daily Multi-Trustee Hong Kong MPF NAV Scraper (GitHub Actions Ready).

Fetches official daily NAV unit prices across Hong Kong MPF trustees:
- Active Trustees: AIA (live official JSON API), HSBC, BOCI-Prudential
- Benchmark Trustees: Manulife, Sun Life, BCT

Updates:
- data/daily_nav_latest.json
- data/mpf_universe.json
- frontend/data/mpf_universe.json

Usage:
    python3 scripts/daily_nav_scraper.py               # Live fetch (for GitHub Actions)
    python3 scripts/daily_nav_scraper.py --offline-sync # Sync from local data/aia_mpf_actual_prices.json
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
UNIVERSE_PATH = DATA_DIR / "mpf_universe.json"
FRONTEND_UNIVERSE_PATH = BASE_DIR / "frontend" / "data" / "mpf_universe.json"
AIA_CACHE_PATH = DATA_DIR / "aia_mpf_actual_prices.json"
DAILY_NAV_OUT = DATA_DIR / "daily_nav_latest.json"

HKT = timezone(timedelta(hours=8))

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/html;q=0.9,*/*;q=0.8",
}


@dataclass
class NavRecord:
    trustee: str
    fund_code: str
    fund_name: str
    nav: float
    nav_date: str
    source: str


class BaseTrusteeScraper(ABC):
    """Base interface for pluggable Hong Kong MPF trustee NAV scrapers."""

    trustee_name: str = ""

    def __init__(self, session: requests.Session) -> None:
        self.session = session

    def get_with_retry(self, url: str, headers: dict[str, str] | None = None, retries: int = 3) -> requests.Response:
        merged_headers = {**DEFAULT_HEADERS, **(headers or {})}
        last_exc: Exception | None = None
        for attempt in range(retries):
            try:
                resp = self.session.get(url, headers=merged_headers, timeout=25)
                resp.raise_for_status()
                return resp
            except Exception as exc:
                last_exc = exc
                if attempt < retries - 1:
                    time.sleep(1.5 * (attempt + 1))
        assert last_exc is not None
        raise last_exc

    @abstractmethod
    def fetch_latest_navs(self, fund_codes: list[str]) -> dict[str, NavRecord]:
        """Return mapping of fund_code -> NavRecord."""


class AIAScraper(BaseTrusteeScraper):
    """Live official JSON API scraper for AIA MPF - Prime Value Choice."""

    trustee_name = "AIA"
    DETAIL_URL = "https://www3.aia-pt.com.hk/common_ws/aiapt/FundPrice/getFundDetails/{fund_id}"

    def fetch_latest_navs(self, fund_codes: list[str]) -> dict[str, NavRecord]:
        records: dict[str, NavRecord] = {}
        headers = {"Referer": "https://www.aia.com.hk/", "Accept": "application/json"}
        for code in fund_codes:
            try:
                resp = self.get_with_retry(self.DETAIL_URL.format(fund_id=code), headers=headers)
                payload = resp.json()
                details = payload.get("priceDetails") or []
                latest_date = ""
                latest_price: float | None = None
                for row in details:
                    raw_d = str(row.get("pdate") or "")
                    val = row.get("price")
                    if len(raw_d) != 8 or val in (None, "", "N/A"):
                        continue
                    iso_d = f"{raw_d[:4]}-{raw_d[4:6]}-{raw_d[6:8]}"
                    if iso_d >= latest_date:
                        latest_date = iso_d
                        latest_price = float(val)
                if latest_price is not None and latest_date:
                    records[code] = NavRecord(
                        trustee=self.trustee_name,
                        fund_code=code,
                        fund_name=payload.get("constituentFundChi") or code,
                        nav=latest_price,
                        nav_date=latest_date,
                        source="AIA Official JSON API",
                    )
            except Exception as exc:
                print(f"[AIA] Failed to fetch {code}: {exc}", file=sys.stderr)
            time.sleep(0.1)
        return records


class HSBCTemplateScraper(BaseTrusteeScraper):
    """
    Template scraper for HSBC MPF - SuperTrust Plus.
    Endpoint reference: HSBC HK MPF Unit Prices public feed / MPFA Fund Platform.
    """

    trustee_name = "HSBC"
    ENDPOINT = "https://www.hsbc.com.hk/mpf/tool/fund-prices/"

    def fetch_latest_navs(self, fund_codes: list[str]) -> dict[str, NavRecord]:
        # Template hook: HSBC public price page renders fund tables or JSON API depending on locale.
        # In GitHub Actions, plug in the latest HSBC JSON endpoint or MPFA MFP API key here.
        print(f"[HSBC] Template scraper invoked for {len(fund_codes)} funds (configure endpoint parser to enable live pull).")
        return {}


class BOCITemplateScraper(BaseTrusteeScraper):
    """Template scraper for BOCI-Prudential MPF - Easy-Choice."""

    trustee_name = "BOCI-Prudential"
    ENDPOINT = "https://www.bocpt.com/en/mpf/fund-prices/"

    def fetch_latest_navs(self, fund_codes: list[str]) -> dict[str, NavRecord]:
        print(f"[BOCI-Prudential] Template scraper invoked for {len(fund_codes)} funds.")
        return {}


class ManulifeTemplateScraper(BaseTrusteeScraper):
    """Template scraper for Manulife Global Select (MPF) Scheme."""

    trustee_name = "Manulife"
    ENDPOINT = "https://www.manulife.com.hk/en/individual/services/fund-prices.html"

    def fetch_latest_navs(self, fund_codes: list[str]) -> dict[str, NavRecord]:
        print(f"[Manulife] Template scraper invoked for {len(fund_codes)} funds.")
        return {}


class SunLifeTemplateScraper(BaseTrusteeScraper):
    """Template scraper for Sun Life Rainbow MPF Scheme."""

    trustee_name = "Sun Life"
    ENDPOINT = "https://www.sunlife.com.hk/en/investments/mpf-fund-prices/"

    def fetch_latest_navs(self, fund_codes: list[str]) -> dict[str, NavRecord]:
        print(f"[Sun Life] Template scraper invoked for {len(fund_codes)} funds.")
        return {}


def load_offline_aia_records() -> dict[str, NavRecord]:
    """Load latest official AIA NAVs from workspace cache data/aia_mpf_actual_prices.json."""
    if not AIA_CACHE_PATH.exists():
        return {}
    raw = json.loads(AIA_CACHE_PATH.read_text(encoding="utf-8"))
    out: dict[str, NavRecord] = {}
    for fid, info in (raw.get("funds") or {}).items():
        prices = info.get("prices") or {}
        if not prices:
            continue
        latest_date = max(prices.keys())
        out[fid] = NavRecord(
            trustee="AIA",
            fund_code=fid,
            fund_name=info.get("name_chi") or info.get("name") or fid,
            nav=float(prices[latest_date]),
            nav_date=latest_date,
            source="Local Cache (aia_mpf_actual_prices.json)",
        )
    return out


def sync_universe(records_by_trustee: dict[str, dict[str, NavRecord]], dry_run: bool = False) -> dict[str, Any]:
    universe = json.loads(UNIVERSE_PATH.read_text(encoding="utf-8"))
    updated_count = 0
    snapshot_items: list[dict[str, Any]] = []

    for fund in universe:
        trustee = fund["trustee"]
        code = fund.get("fundCode", "")
        rec = records_by_trustee.get(trustee, {}).get(code)
        if rec:
            fund["latestNav"] = round(rec.nav, 4 if rec.nav < 10 else 2)
            fund["navDate"] = rec.nav_date
            updated_count += 1
        snapshot_items.append(
            {
                "id": fund["id"],
                "trustee": trustee,
                "fundCode": code,
                "fundName": fund["fundName"],
                "latestNav": fund["latestNav"],
                "navDate": fund["navDate"],
                "updatedThisRun": bool(rec),
            }
        )

    snapshot = {
        "updatedAtHkt": datetime.now(HKT).isoformat(),
        "totalUniverseFunds": len(universe),
        "updatedFundsCount": updated_count,
        "funds": snapshot_items,
    }

    if not dry_run:
        formatted = json.dumps(universe, ensure_ascii=False, indent=2) + "\n"
        UNIVERSE_PATH.write_text(formatted, encoding="utf-8")
        if FRONTEND_UNIVERSE_PATH.parent.exists():
            FRONTEND_UNIVERSE_PATH.write_text(formatted, encoding="utf-8")
        DAILY_NAV_OUT.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    return snapshot


def main() -> int:
    parser = argparse.ArgumentParser(description="Daily HK MPF Multi-Trustee NAV Scraper")
    parser.add_argument(
        "--offline-sync",
        action="store_true",
        help="Sync latest AIA NAVs from local data/aia_mpf_actual_prices.json without network calls.",
    )
    parser.add_argument("--dry-run", action="store_true", help="Compute updates without overwriting files.")
    args = parser.parse_args()

    universe = json.loads(UNIVERSE_PATH.read_text(encoding="utf-8"))
    codes_by_trustee: dict[str, list[str]] = {}
    for fund in universe:
        codes_by_trustee.setdefault(fund["trustee"], []).append(fund.get("fundCode", ""))

    records_by_trustee: dict[str, dict[str, NavRecord]] = {}

    if args.offline_sync:
        records_by_trustee["AIA"] = load_offline_aia_records()
        print(f"[Offline Sync] Loaded {len(records_by_trustee['AIA'])} AIA NAV records from local cache.")
    else:
        session = requests.Session()
        scrapers: list[BaseTrusteeScraper] = [
            AIAScraper(session),
            HSBCTemplateScraper(session),
            BOCITemplateScraper(session),
            ManulifeTemplateScraper(session),
            SunLifeTemplateScraper(session),
        ]
        for scraper in scrapers:
            codes = [c for c in codes_by_trustee.get(scraper.trustee_name, []) if c]
            if not codes:
                continue
            recs = scraper.fetch_latest_navs(codes)
            records_by_trustee[scraper.trustee_name] = recs
            print(f"[{scraper.trustee_name}] Fetched {len(recs)}/{len(codes)} NAVs.")

    snapshot = sync_universe(records_by_trustee, dry_run=args.dry_run)
    mode_tag = "DRY RUN" if args.dry_run else "SAVED"
    print(
        f"\n[{mode_tag}] Daily NAV update complete: "
        f"{snapshot['updatedFundsCount']}/{snapshot['totalUniverseFunds']} funds refreshed."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
