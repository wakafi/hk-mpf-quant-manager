#!/usr/bin/env python3
"""Fetch daily market index, ETF, bond, yield, and FX proxy series from CNBC & Frankfurter."""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

import requests

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
OUTPUT_PATH = DATA_DIR / "market_proxies.json"

CNBC_SYMBOLS: dict[str, dict[str, str]] = {
    # Equities
    ".SPX": {"group": "equities", "desc": "S&P 500 Index", "ccy": "USD"},
    ".IXIC": {"group": "equities", "desc": "Nasdaq Composite Index", "ccy": "USD"},
    "SPY": {"group": "equities", "desc": "SPDR S&P 500 ETF", "ccy": "USD"},
    "XLV": {"group": "equities", "desc": "Health Care Select Sector SPDR", "ccy": "USD"},
    ".HSI": {"group": "equities", "desc": "Hang Seng Index", "ccy": "HKD"},
    ".HSCE": {"group": "equities", "desc": "Hang Seng China Enterprises Index", "ccy": "HKD"},
    ".HSTECH": {"group": "equities", "desc": "Hang Seng TECH Index", "ccy": "HKD"},
    ".CSI300": {"group": "equities", "desc": "CSI 300 Index", "ccy": "CNY"},
    "2800-HK": {"group": "equities", "desc": "Tracker Fund of Hong Kong", "ccy": "HKD"},
    ".TWII": {"group": "equities", "desc": "TAIEX (Taiwan Weighted)", "ccy": "TWD"},
    ".KS11": {"group": "equities", "desc": "KOSPI (South Korea)", "ccy": "KRW"},
    ".N225": {"group": "equities", "desc": "Nikkei 225 Index", "ccy": "JPY"},
    ".AXJO": {"group": "equities", "desc": "S&P/ASX 200 Index", "ccy": "AUD"},
    ".NSEI": {"group": "equities", "desc": "NIFTY 50 Index", "ccy": "INR"},
    ".STOXX": {"group": "equities", "desc": "STOXX Europe 600 Index", "ccy": "EUR"},
    ".FTSE": {"group": "equities", "desc": "FTSE 100 Index", "ccy": "GBP"},
    ".GDAXI": {"group": "equities", "desc": "DAX Performance Index", "ccy": "EUR"},
    ".FCHI": {"group": "equities", "desc": "CAC 40 Index", "ccy": "EUR"},
    ".SSMI": {"group": "equities", "desc": "SMI Switzerland Index", "ccy": "CHF"},
    ".GSPTSE": {"group": "equities", "desc": "S&P/TSX Composite Index", "ccy": "CAD"},
    "VT": {"group": "equities", "desc": "Vanguard Total World Stock ETF", "ccy": "USD"},
    "ACWI": {"group": "equities", "desc": "iShares MSCI ACWI ETF", "ccy": "USD"},
    "URTH": {"group": "equities", "desc": "iShares MSCI World ETF", "ccy": "USD"},
    "VYMI": {"group": "equities", "desc": "Vanguard Intl High Div Yield ETF", "ccy": "USD"},
    "VYM": {"group": "equities", "desc": "Vanguard High Div Yield ETF", "ccy": "USD"},
    "GLD": {"group": "equities", "desc": "SPDR Gold Shares", "ccy": "USD"},
    # Bonds & Yields
    "BND": {"group": "bonds", "desc": "Vanguard Total Bond Market ETF (US)", "ccy": "USD"},
    "BNDX": {"group": "bonds", "desc": "Vanguard Total Intl Bond ETF (USD Hedged)", "ccy": "USD"},
    "IEF": {"group": "bonds", "desc": "iShares 7-10 Year Treasury Bond ETF", "ccy": "USD"},
    "TLT": {"group": "bonds", "desc": "iShares 20+ Year Treasury Bond ETF", "ccy": "USD"},
    "BWX": {"group": "bonds", "desc": "SPDR Bloomberg Intl Treasury Bond ETF (Unhedged)", "ccy": "USD"},
    "IGOV": {"group": "bonds", "desc": "iShares Intl Treasury Bond ETF (Unhedged)", "ccy": "USD"},
    "EMB": {"group": "bonds", "desc": "iShares JPM USD EM Bond ETF", "ccy": "USD"},
    "LQD": {"group": "bonds", "desc": "iShares iBoxx $ Inv Grade Corp Bond ETF", "ccy": "USD"},
    "2819-HK": {"group": "bonds", "desc": "ABF Hong Kong Bond Index Fund", "ccy": "HKD"},
    "2821-HK": {"group": "bonds", "desc": "ABF Pan Asia Bond Index Fund", "ccy": "USD"},
    "US10Y": {"group": "yields", "desc": "US 10Y Treasury Yield", "ccy": "PCT"},
    "DE10Y": {"group": "yields", "desc": "Germany 10Y Bund Yield", "ccy": "PCT"},
    "GB10Y": {"group": "yields", "desc": "UK 10Y Gilt Yield", "ccy": "PCT"},
    "JP10Y": {"group": "yields", "desc": "Japan 10Y JGB Yield", "ccy": "PCT"},
    "CN10Y": {"group": "yields", "desc": "China 10Y Gov Yield", "ccy": "PCT"},
    # FX (convention noted in normalize step)
    "HKD=": {"group": "fx", "desc": "USD/HKD", "quote": "PER_USD"},
    "EUR=": {"group": "fx", "desc": "EUR/USD", "quote": "USD_PER_CCY"},
    "GBP=": {"group": "fx", "desc": "GBP/USD", "quote": "USD_PER_CCY"},
    "JPY=": {"group": "fx", "desc": "USD/JPY", "quote": "PER_USD"},
    "TWD=": {"group": "fx", "desc": "USD/TWD", "quote": "PER_USD"},
    "KRW=": {"group": "fx", "desc": "USD/KRW", "quote": "PER_USD"},
    "CNY=": {"group": "fx", "desc": "USD/CNY", "quote": "PER_USD"},
    "AUD=": {"group": "fx", "desc": "AUD/USD", "quote": "USD_PER_CCY"},
    "CHF=": {"group": "fx", "desc": "USD/CHF", "quote": "PER_USD"},
    "CAD=": {"group": "fx", "desc": "USD/CAD", "quote": "PER_USD"},
    "INR=": {"group": "fx", "desc": "USD/INR", "quote": "PER_USD"},
}

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}


def fetch_cnbc_symbol(
    session: requests.Session,
    symbol: str,
    start_date: str = "2026-10-20",
    retries: int = 4,
) -> dict[str, dict[str, float]]:
    """Fetch daily OHLC bars from CNBC chart API from start_date onward."""
    encoded_sym = quote(symbol, safe="")
    timeframes = ("3M", "1Y", "6M")
    last_exc: Exception | None = None
    for attempt in range(retries):
        tf = timeframes[min(attempt, len(timeframes) - 1)]
        url = f"https://ts-api.cnbc.com/harmony/app/charts/{tf}.json?symbol={encoded_sym}"
        try:
            resp = session.get(url, headers=HEADERS, timeout=20)
            resp.raise_for_status()
            bars = resp.json().get("barData", {}).get("priceBars", [])
            series: dict[str, dict[str, float]] = {}
            for b in bars:
                tt = str(b.get("tradeTime") or "")
                if len(tt) < 8:
                    continue
                date_str = f"{tt[0:4]}-{tt[4:6]}-{tt[6:8]}"
                if date_str < start_date:
                    continue
                close_val = b.get("close")
                if close_val is None:
                    continue
                series[date_str] = {
                    "close": float(close_val),
                    "adjclose": float(close_val),
                }
            if not series:
                raise ValueError(f"Empty priceBars for {symbol} ({tf})")
            return dict(sorted(series.items()))
        except Exception as exc:
            last_exc = exc
            if attempt < retries - 1:
                time.sleep(1.5 * (attempt + 1))
    assert last_exc is not None
    raise last_exc


def fetch_frankfurter_fx(
    session: requests.Session,
    start_date: str = "2026-10-20",
    retries: int = 4,
) -> dict[str, dict[str, float]]:
    """Fetch ECB daily FX rates (base=USD) from Frankfurter API as cross-check / SGD/IDR/PHP."""
    end_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    url = f"https://api.frankfurter.dev/v1/{start_date}..{end_date}?base=USD"
    last_exc: Exception | None = None
    for attempt in range(retries):
        try:
            resp = session.get(url, headers=HEADERS, timeout=20)
            resp.raise_for_status()
            return resp.json().get("rates", {})
        except Exception as exc:
            last_exc = exc
            if attempt < retries - 1:
                time.sleep(1.5 * (attempt + 1))
    assert last_exc is not None
    raise last_exc


def main() -> int:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    session = requests.Session()
    out: dict[str, dict] = {
        "fetched_at": datetime.now(timezone(timedelta(hours=8))).isoformat(),
        "source": "CNBC ts-api + Frankfurter ECB FX",
        "symbols": {},
        "frankfurter_usd_rates": {},
        "errors": {},
    }

    total = len(CNBC_SYMBOLS)
    for idx, (sym, meta) in enumerate(CNBC_SYMBOLS.items(), 1):
        try:
            series = fetch_cnbc_symbol(session, sym)
            out["symbols"][sym] = {**meta, "series": series}
            print(f"[{idx}/{total}] OK {sym:10s}: {len(series)} days")
        except Exception as exc:
            out["errors"][sym] = str(exc)
            print(f"[{idx}/{total}] ERR {sym:10s}: {exc}", file=sys.stderr)
        time.sleep(0.08)

    try:
        out["frankfurter_usd_rates"] = fetch_frankfurter_fx(session)
        print(f"OK Frankfurter FX: {len(out['frankfurter_usd_rates'])} dates")
    except Exception as exc:
        out["errors"]["frankfurter"] = str(exc)
        print(f"ERR Frankfurter: {exc}", file=sys.stderr)

    OUTPUT_PATH.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"\nSaved {len(out['symbols'])} CNBC symbols to {OUTPUT_PATH} ({len(out['errors'])} errors).")
    return 0 if out["symbols"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
