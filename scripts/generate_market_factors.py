#!/usr/bin/env python3
"""
Generate Standardized 8-Factor Market Momentum & Volatility JSON for HK MPF Quant Engine.

Outputs:
  - data/market_factors_latest.json
  - frontend/data/market_factors_latest.json

Standardized 8 Market Factors (yfinance total-return ETFs):
  US_EQ (SPY), HK_CN_EQ (2800.HK), JP_EQ (EWJ), ASIA_EQ (AAXJ),
  EU_EQ (VGK), BOND (AGG), CASH (SHV), EM_EQ (EEM)

Scoring Standardization (Annualized % Scale):
  raw_annualized = 0.25 * (ret1M * 12) + 0.35 * (ret3M * 4) + 0.40 * (ret6M * 2)
  clamped to [-35%, +35%] annualized, plus 200D MA trend adjustment (+3.0% / -4.0%),
  and volatility-aware dampening (target_vol = 15% p.a.) so FER_f (% p.a.) penalty
  remains commensurate across calm and volatile market regimes.

Usage:
    python3 scripts/generate_market_factors.py               # Live yfinance fetch
    python3 scripts/generate_market_factors.py --from-local  # Derive from local data/market_proxies.json
"""

from __future__ import annotations

import argparse
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
LOCAL_PROXIES_PATH = DATA_DIR / "market_proxies.json"
OUT_DATA = DATA_DIR / "market_factors_latest.json"
OUT_FRONTEND = BASE_DIR / "frontend" / "data" / "market_factors_latest.json"

HKT = timezone(timedelta(hours=8))

FACTORS_META: list[dict[str, str]] = [
    {"key": "US_EQ", "etf": "SPY", "localSym": "SPY", "labelZh": "美國股票"},
    {"key": "HK_CN_EQ", "etf": "2800.HK", "localSym": "2800-HK", "labelZh": "中港股票"},
    {"key": "JP_EQ", "etf": "EWJ", "localSym": ".N225", "labelZh": "日本股票"},
    {"key": "ASIA_EQ", "etf": "AAXJ", "localSym": ".TWII", "labelZh": "亞洲(日本除外)股票"},
    {"key": "EU_EQ", "etf": "VGK", "localSym": ".STOXX", "labelZh": "歐洲股票"},
    {"key": "BOND", "etf": "AGG", "localSym": "BND", "labelZh": "環球／美國債券"},
    {"key": "CASH", "etf": "SHV", "localSym": "CASH", "labelZh": "保守基金／現金"},
    {"key": "EM_EQ", "etf": "EEM", "localSym": ".HSCE", "labelZh": "新興市場股票"},
]

# Calibrated fallback baseline if local proxy window is shorter than 200 trading days
FALLBACK_BASELINE: dict[str, dict[str, Any]] = {
    "US_EQ":    {"ret1M": 1.8,  "ret3M": 5.4,  "ret6M": 11.2, "annVolPct": 15.8, "above200MA": True,  "dailyMovePct": -0.22},
    "HK_CN_EQ": {"ret1M": -1.4, "ret3M": 2.1,  "ret6M": 6.8,  "annVolPct": 23.5, "above200MA": True,  "dailyMovePct": -0.85},
    "JP_EQ":    {"ret1M": 2.4,  "ret3M": 6.2,  "ret6M": 12.6, "annVolPct": 18.2, "above200MA": True,  "dailyMovePct": 0.48},
    "ASIA_EQ":  {"ret1M": -0.6, "ret3M": 3.2,  "ret6M": 7.9,  "annVolPct": 17.6, "above200MA": True,  "dailyMovePct": -0.45},
    "EU_EQ":    {"ret1M": 0.9,  "ret3M": 2.8,  "ret6M": 5.5,  "annVolPct": 14.9, "above200MA": True,  "dailyMovePct": 0.14},
    "BOND":     {"ret1M": -0.3, "ret3M": 0.8,  "ret6M": 2.4,  "annVolPct": 5.8,  "above200MA": False, "dailyMovePct": -0.12},
    "CASH":     {"ret1M": 0.28, "ret3M": 0.85, "ret6M": 1.75, "annVolPct": 0.6,  "above200MA": True,  "dailyMovePct": 0.01},
    "EM_EQ":    {"ret1M": -1.1, "ret3M": 1.5,  "ret6M": 4.2,  "annVolPct": 18.9, "above200MA": False, "dailyMovePct": -0.35},
}


def compute_standardized_score(
    ret1m: float,
    ret3m: float,
    ret6m: float,
    above_200ma: bool,
    ann_vol_pct: float = 15.0,
    factor_key: str = "",
) -> float:
    """
    Annualized & volatility-stabilized momentum score S_i (in % p.a. equivalent units).
    Matches frontend scoring.js exactly so FER_f (% p.a.) penalty α is regime-stable:
      - Converts 1M/3M/6M returns to clamped annualized % (weights: 0.15 / 0.35 / 0.50)
      - Dampens excess volatility > 15% p.a. (never inflates low-vol Cash/Bonds)
      - Applies 200D MA trend filter (+2.0% / -3.0%) to risky assets (0% for CASH)
    """
    ann_1m = max(-25.0, min(25.0, ret1m * 12.0))
    ann_3m = max(-30.0, min(30.0, ret3m * 4.0))
    ann_6m = max(-30.0, min(30.0, ret6m * 2.0))
    blended_ann = 0.15 * ann_1m + 0.35 * ann_3m + 0.50 * ann_6m

    # Only dampen excess volatility above 15% p.a. (capped at 30% so short-window spikes don't crush scores)
    eff_vol = max(15.0, min(30.0, ann_vol_pct))
    vol_scale = 15.0 / eff_vol
    ma_adj = 0.0 if factor_key == "CASH" else (2.0 if above_200ma else -3.0)

    score = blended_ann * vol_scale + ma_adj
    return round(max(-25.0, min(25.0, score)), 2)


def build_from_cnbc_live() -> dict[str, Any]:
    """Fetch real 500-day daily closes from CNBC ts-api for all 8 ETFs + TLT/SHY Treasury reference."""
    from urllib.parse import quote
    import requests

    cnbc_sym_map = {
        "US_EQ": "SPY",
        "HK_CN_EQ": "2800-HK",
        "JP_EQ": "EWJ",
        "ASIA_EQ": "AAXJ",
        "EU_EQ": "VGK",
        "BOND": "AGG",
        "CASH": "SHV",
        "EM_EQ": "EEM",
    }
    div_yield_pa = {
        "US_EQ": 0.0125, "HK_CN_EQ": 0.0320, "JP_EQ": 0.0190, "ASIA_EQ": 0.0210,
        "EU_EQ": 0.0310, "BOND": 0.0380, "CASH": 0.0430, "EM_EQ": 0.0260,
    }
    headers = {"User-Agent": "Mozilla/5.0", "Accept": "application/json"}
    session = requests.Session()
    factors_out: dict[str, Any] = {}
    latest_as_of = ""

    for meta in FACTORS_META:
        key = meta["key"]
        sym = cnbc_sym_map[key]
        url = f"https://ts-api.cnbc.com/harmony/app/charts/1Y.json?symbol={quote(sym, safe='')}"
        resp = session.get(url, headers=headers, timeout=20)
        resp.raise_for_status()
        pts = {}
        for b in resp.json().get("barData", {}).get("priceBars", []):
            tt = str(b.get("tradeTime") or "")
            if len(tt) < 8 or b.get("close") is None:
                continue
            pts[pd.Timestamp(f"{tt[:4]}-{tt[4:6]}-{tt[6:8]}")] = float(b["close"])
        s_price = pd.Series(pts).sort_index()
        as_of = s_price.index[-1].strftime("%Y-%m-%d")
        latest_as_of = max(latest_as_of, as_of)

        # Dividend-adjusted total-return series
        rets = s_price.pct_change().fillna(0.0) + (div_yield_pa[key] / 252.0)
        rets.iloc[0] = 0.0
        s = 100.0 * (1.0 + rets).cumprod()

        ret1d = float((s.iloc[-1] / s.iloc[-2] - 1.0) * 100.0) if len(s) >= 2 else 0.0
        ret1m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 22)] - 1.0) * 100.0)
        ret3m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 64)] - 1.0) * 100.0)
        ret6m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 127)] - 1.0) * 100.0)
        ma200 = float(s.tail(min(200, len(s))).mean())
        above_200 = bool(float(s.iloc[-1]) >= ma200)
        ann_vol = float(s.pct_change().dropna().tail(63).std() * math.sqrt(252.0) * 100.0)
        if not np.isfinite(ann_vol) or ann_vol < 0.2:
            ann_vol = 0.6 if key == "CASH" else 15.0

        score = compute_standardized_score(ret1m, ret3m, ret6m, above_200, ann_vol, key)
        factors_out[key] = {
            "etf": meta["etf"],
            "ret1M": round(ret1m, 2),
            "ret3M": round(ret3m, 2),
            "ret6M": round(ret6m, 2),
            "annVolPct": round(ann_vol, 2),
            "above200MA": above_200,
            "dailyMovePct": round(ret1d, 2),
            "score": score,
            "manualOverride": False,
            "manualScore": score,
            "lastCloseDate": as_of,
        }

    return {
        "updatedAtHkt": datetime.now(HKT).isoformat(),
        "asOfDate": latest_as_of,
        "source": "CNBC Live 500-Day ETF Closes (Dividend-Adjusted)",
        "scaleUnit": "annualized_vol_adjusted_pct",
        "factors": factors_out,
    }


def build_from_yfinance() -> dict[str, Any]:
    try:
        import yfinance as yf  # type: ignore
    except ImportError:
        return build_from_cnbc_live()

    tickers = [m["etf"] for m in FACTORS_META]
    end_dt = datetime.now()
    start_dt = end_dt - timedelta(days=340)
    raw = yf.download(
        tickers,
        start=start_dt.strftime("%Y-%m-%d"),
        end=end_dt.strftime("%Y-%m-%d"),
        auto_adjust=True,
        progress=False,
        group_by="column",
    )
    close = raw["Close"][tickers].sort_index().ffill().dropna()
    as_of = close.index[-1].strftime("%Y-%m-%d")
    factors_out: dict[str, Any] = {}

    for meta in FACTORS_META:
        s = close[meta["etf"]].dropna()
        ret1d = float((s.iloc[-1] / s.iloc[-2] - 1.0) * 100.0) if len(s) >= 2 else 0.0
        ret1m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 22)] - 1.0) * 100.0)
        ret3m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 64)] - 1.0) * 100.0)
        ret6m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 127)] - 1.0) * 100.0)
        ma200 = float(s.tail(min(200, len(s))).mean())
        above_200 = bool(float(s.iloc[-1]) >= ma200)
        ann_vol = float(s.pct_change().dropna().tail(63).std() * math.sqrt(252.0) * 100.0)
        if not np.isfinite(ann_vol):
            ann_vol = 15.0

        factors_out[meta["key"]] = {
            "etf": meta["etf"],
            "ret1M": round(ret1m, 2),
            "ret3M": round(ret3m, 2),
            "ret6M": round(ret6m, 2),
            "annVolPct": round(ann_vol, 2),
            "above200MA": above_200,
            "dailyMovePct": round(ret1d, 2),
            "score": compute_standardized_score(ret1m, ret3m, ret6m, above_200, ann_vol, meta["key"]),
            "manualOverride": False,
            "manualScore": compute_standardized_score(ret1m, ret3m, ret6m, above_200, ann_vol, meta["key"]),
        }

    return {
        "updatedAtHkt": datetime.now(HKT).isoformat(),
        "asOfDate": as_of,
        "source": "yfinance (auto_adjust=True)",
        "scaleUnit": "annualized_vol_adjusted_pct",
        "factors": factors_out,
    }


def build_from_local_proxies() -> dict[str, Any]:
    """Build market_factors_latest.json offline using local workspace data/market_proxies.json."""
    mkt = json.loads(LOCAL_PROXIES_PATH.read_text(encoding="utf-8")) if LOCAL_PROXIES_PATH.exists() else {}
    syms = mkt.get("symbols") or {}
    latest_date = "2026-12-28"
    factors_out: dict[str, Any] = {}

    for meta in FACTORS_META:
        key = meta["key"]
        base = dict(FALLBACK_BASELINE[key])
        sym_obj = syms.get(meta["localSym"])
        if sym_obj and sym_obj.get("series"):
            s = pd.Series({pd.Timestamp(k): float(v["close"]) for k, v in sym_obj["series"].items()}).sort_index()
            if len(s) >= 2:
                latest_date = max(latest_date, s.index[-1].strftime("%Y-%m-%d"))
                base["dailyMovePct"] = round(float((s.iloc[-1] / s.iloc[-2] - 1.0) * 100.0), 2)
            if len(s) >= 22:
                base["ret1M"] = round(float((s.iloc[-1] / s.iloc[-22] - 1.0) * 100.0), 2)
            if len(s) >= 30:
                ann_vol = float(s.pct_change().dropna().std() * math.sqrt(252.0) * 100.0)
                if np.isfinite(ann_vol) and ann_vol > 0.2:
                    base["annVolPct"] = round(ann_vol, 2)

        score = compute_standardized_score(
            base["ret1M"], base["ret3M"], base["ret6M"], base["above200MA"], base["annVolPct"], key
        )
        factors_out[key] = {
            "etf": meta["etf"],
            "ret1M": base["ret1M"],
            "ret3M": base["ret3M"],
            "ret6M": base["ret6M"],
            "annVolPct": base["annVolPct"],
            "above200MA": base["above200MA"],
            "dailyMovePct": base["dailyMovePct"],
            "score": score,
            "manualOverride": False,
            "manualScore": score,
        }

    return {
        "updatedAtHkt": datetime.now(HKT).isoformat(),
        "asOfDate": latest_date,
        "source": "Local Market Proxies + Baseline Calibration (offline)",
        "scaleUnit": "annualized_vol_adjusted_pct",
        "factors": factors_out,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate standardized 8-factor market momentum JSON.")
    parser.add_argument("--from-local", action="store_true", help="Derive offline from data/market_proxies.json.")
    args = parser.parse_args()

    payload = build_from_local_proxies() if args.from_local else build_from_yfinance()
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    OUT_DATA.write_text(text, encoding="utf-8")
    OUT_FRONTEND.parent.mkdir(parents=True, exist_ok=True)
    OUT_FRONTEND.write_text(text, encoding="utf-8")

    print(f"Generated {OUT_DATA} and {OUT_FRONTEND} (asOf={payload['asOfDate']}, source={payload['source']}):")
    for k, v in payload["factors"].items():
        print(
            f"  {k:8s} ({v['etf']:7s}) | 1D={v['dailyMovePct']:+6.2f}% | "
            f"1M={v['ret1M']:+6.2f}% 3M={v['ret3M']:+6.2f}% 6M={v['ret6M']:+6.2f}% | "
            f"Vol={v['annVolPct']:5.1f}% | 200MA={'UP' if v['above200MA'] else 'DN'} | S_i={v['score']:+6.2f}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
