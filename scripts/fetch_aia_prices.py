#!/usr/bin/env python3
"""Fetch official daily NAV unit prices for all AIA MPF - Prime Value Choice funds."""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
OUTPUT_PATH = DATA_DIR / "aia_mpf_actual_prices.json"

LIST_URL = "https://www3.aia-pt.com.hk/common_ws/aiapt/FundPrice/getFundPriceList/mpf"
DETAIL_URL = "https://www3.aia-pt.com.hk/common_ws/aiapt/FundPrice/getFundDetails/{fund_id}"

UNITISED_IDS = [
    "NF", "NA",
    "3G", "3E", "3F", "83",
    "3D", "63", "R3",
    "3H", "93",
    "L3", "E3", "D3", "N3", "53",
    "W3", "B3", "V3", "3J",
]

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
    "Referer": "https://www.aia.com.hk/",
}


def fetch_fund_details(
    session: requests.Session,
    fund_id: str,
    start_date: str = "2026-10-20",
    retries: int = 4,
) -> dict:
    last_exc: Exception | None = None
    for attempt in range(retries):
        try:
            resp = session.get(DETAIL_URL.format(fund_id=fund_id), headers=HEADERS, timeout=25)
            resp.raise_for_status()
            d = resp.json()
            break
        except Exception as exc:
            last_exc = exc
            if attempt < retries - 1:
                time.sleep(1.5 * (attempt + 1))
    else:
        assert last_exc is not None
        raise last_exc

    prices: dict[str, float] = {}
    for row in d.get("priceDetails", []):
        pd_raw = str(row.get("pdate") or "")
        if len(pd_raw) != 8:
            continue
        date_str = f"{pd_raw[0:4]}-{pd_raw[4:6]}-{pd_raw[6:8]}"
        if date_str < start_date:
            continue
        val = row.get("price")
        if val is None or val == "" or val == "N/A":
            continue
        prices[date_str] = float(val)

    return {
        "fundCode": d.get("fundCode") or fund_id,
        "name": d.get("constituentFund"),
        "name_chi": d.get("constituentFundChi"),
        "scheme": d.get("scheme"),
        "scheme_chi": d.get("schemeChi"),
        "category": d.get("fundCategory"),
        "category_chi": d.get("fundCategoryChi"),
        "risk_class": d.get("fundRisk"),
        "prices": dict(sorted(prices.items())),
    }


def main() -> int:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    session = requests.Session()

    out: dict[str, dict] = {
        "fetched_at": datetime.now(timezone(timedelta(hours=8))).isoformat(),
        "source": "https://www3.aia-pt.com.hk/common_ws/aiapt/FundPrice/",
        "funds": {},
        "non_unitised": {
            "T3": {
                "fundCode": "T3",
                "name": "Guaranteed Portfolio",
                "name_chi": "保證組合",
                "category": "Guaranteed Fund",
                "category_chi": "保證基金",
                "note": "Non-unitised fund; no daily NAV unit price. Interest accrues daily at declared interim/annual rate (>=0% p.a.).",
            }
        },
        "errors": {},
    }

    for idx, fid in enumerate(UNITISED_IDS, 1):
        try:
            info = fetch_fund_details(session, fid)
            out["funds"][fid] = info
            dates = list(info["prices"].keys())
            last_d = dates[-1] if dates else None
            last_p = info["prices"][last_d] if last_d else None
            print(f"[{idx:2d}/{len(UNITISED_IDS)}] OK {fid:3s} {info['name_chi']}: {len(dates)} days (latest {last_d}: {last_p})")
        except Exception as exc:
            out["errors"][fid] = str(exc)
            print(f"[{idx:2d}/{len(UNITISED_IDS)}] ERR {fid}: {exc}", file=sys.stderr)
        time.sleep(0.08)

    OUTPUT_PATH.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nSaved {len(out['funds'])} unitised funds to {OUTPUT_PATH} ({len(out['errors'])} errors).")
    return 0 if len(out["funds"]) == len(UNITISED_IDS) else 1


if __name__ == "__main__":
    raise SystemExit(main())
