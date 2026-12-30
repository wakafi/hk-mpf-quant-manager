#!/usr/bin/env python3
"""
2-Year Look-Through Fund Scoring Engine Accuracy Backtester (Unknown-Price T+1 / T+2 Aware).

Evaluates the exact 8-factor HK MPF Fund Scoring Engine across all 45 funds in
data/mpf_universe.json over the past 24 monthly rebalance dates (2-year out-of-sample window,
preceded by a 1-year warmup for 200-day moving averages and realized volatility).

Strict Forward-Pricing (未知價) & Point-in-Time Discipline:
  - On each monthly As-Of Date T (before 16:00 HKT cut-off):
      * US-listed ETFs (SPY, EWJ, AAXJ, VGK, AGG, SHV, EEM) use US close strictly prior to
        HK 16:00 cut-off (shifted +1 HK day -> zero look-ahead bias!).
      * HK-listed 2800.HK uses same-day HK close (or prior close if pre-close).
  - Forward Execution Settlement Modes (未知價成交):
      * T+1 (0-day out-of-market gap): Redemption & subscription settle at Day T+1 close
        (unknown price at decision time T); new exposure earns returns from Day T+2 through
        next rebalance T_next+1.
      * T+2 (1-day CASH_GAP): Redemption settles at Day T+1 close; Day T+2 is CASH_GAP
        (0% return, 0% FER fee); subscription settles at Day T+2 close; new exposure earns
        returns from Day T+3 through next rebalance T_next+1.

Outputs:
  - data/scoring_backtest_2y.json
  - frontend/data/scoring_backtest_2y.json
  - reports/scoring_backtest_2y_report.md

Usage:
    python3 scripts/backtest_scoring_engine.py                # Live yfinance 3-year fetch (1Y warmup + 2Y eval)
    python3 scripts/backtest_scoring_engine.py --offline-demo # Offline calibrated 3-year panel anchored to local data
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
REPORT_DIR = BASE_DIR / "reports"
UNIVERSE_PATH = DATA_DIR / "mpf_universe.json"
LOCAL_PROXIES_PATH = DATA_DIR / "market_proxies.json"
OUT_DATA = DATA_DIR / "scoring_backtest_2y.json"
OUT_FRONTEND = BASE_DIR / "frontend" / "data" / "scoring_backtest_2y.json"
OUT_MD = REPORT_DIR / "scoring_backtest_2y_report.md"

HKT = timezone(timedelta(hours=8))

FACTOR_ORDER = ["US_EQ", "HK_CN_EQ", "JP_EQ", "ASIA_EQ", "EU_EQ", "BOND", "CASH", "EM_EQ"]
FACTOR_TO_ETF = {
    "US_EQ": "SPY",
    "HK_CN_EQ": "2800.HK",
    "JP_EQ": "EWJ",
    "ASIA_EQ": "AAXJ",
    "EU_EQ": "VGK",
    "BOND": "AGG",
    "CASH": "SHV",
    "EM_EQ": "EEM",
}
US_TIMEZONE_FACTORS = ["US_EQ", "JP_EQ", "ASIA_EQ", "EU_EQ", "BOND", "CASH", "EM_EQ"]

DEFAULT_ALPHA_FER = 1.5
DEFAULT_BETA_ALPHA = 1.0


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def compute_standardized_factor_score(
    ret1m: float,
    ret3m: float,
    ret6m: float,
    above_200ma: bool,
    ann_vol_pct: float,
    factor_key: str,
) -> float:
    """Exact mirror of frontend scoring.js & scripts/generate_market_factors.py."""
    ann_1m = clamp(ret1m * 12.0, -25.0, 25.0)
    ann_3m = clamp(ret3m * 4.0, -30.0, 30.0)
    ann_6m = clamp(ret6m * 2.0, -30.0, 30.0)
    blended_ann = 0.15 * ann_1m + 0.35 * ann_3m + 0.50 * ann_6m

    eff_vol = clamp(ann_vol_pct, 15.0, 30.0)
    vol_scale = 15.0 / eff_vol
    ma_adj = 0.0 if factor_key == "CASH" else (2.0 if above_200ma else -3.0)
    return round(clamp(blended_ann * vol_scale + ma_adj, -25.0, 25.0), 2)


def spearman_rank_corr(x: list[float], y: list[float]) -> float:
    """Exact Spearman rank correlation without requiring scipy."""
    if len(x) < 3 or len(x) != len(y):
        return 0.0
    sx = pd.Series(x, dtype=float).rank(method="average")
    sy = pd.Series(y, dtype=float).rank(method="average")
    if sx.std() == 0 or sy.std() == 0:
        return 0.0
    val = float(sx.corr(sy))
    return val if math.isfinite(val) else 0.0


def fetch_cnbc_3y_panel() -> tuple[pd.DataFrame, str]:
    """
    Live real-market fetcher using CNBC ts-api:
      - 1Y.json returns 500 real daily trading bars (full 2-year daily window: 2024-12-31 -> latest)
      - 5Y.json returns real weekly bars (used strictly for 1-year pre-window 2023-12..2024-12 warmup
        so 200D MA & 126D momentum are exact on Month 1 = 2024-12-31!)
    Note: CNBC returns price-only ETF closes; for SHV/AGG we add realistic trailing ETF dividend
    accrual (SHV ~4.3% p.a. / AGG ~4.1% p.a. annualized daily) when yfinance auto_adjust is absent
    so cash/bond total returns reflect real income distributions!
    """
    from urllib.parse import quote
    import requests

    cnbc_map = {
        "US_EQ": "SPY",
        "HK_CN_EQ": "2800-HK",
        "JP_EQ": "EWJ",
        "ASIA_EQ": "AAXJ",
        "EU_EQ": "VGK",
        "BOND": "AGG",
        "CASH": "SHV",
        "EM_EQ": "EEM",
    }
    # Approximate ETF distribution yields (% p.a.) to convert CNBC price closes -> total-return proxy
    div_yield_pa = {
        "US_EQ": 0.0125,
        "HK_CN_EQ": 0.0320,
        "JP_EQ": 0.0190,
        "ASIA_EQ": 0.0210,
        "EU_EQ": 0.0310,
        "BOND": 0.0380,
        "CASH": 0.0430,
        "EM_EQ": 0.0260,
    }
    headers = {"User-Agent": "Mozilla/5.0", "Accept": "application/json"}
    warmup_start = pd.Timestamp("2023-11-01")
    series_map: dict[str, pd.Series] = {}
    session = requests.Session()

    for fac, sym in cnbc_map.items():
        # 1. Fetch 500 real daily bars (2 full years)
        u1 = f"https://ts-api.cnbc.com/harmony/app/charts/1Y.json?symbol={quote(sym, safe='')}"
        r1 = session.get(u1, headers=headers, timeout=25)
        r1.raise_for_status()
        daily_pts: dict[pd.Timestamp, float] = {}
        for b in r1.json().get("barData", {}).get("priceBars", []):
            tt = str(b.get("tradeTime") or "")
            if len(tt) < 8 or b.get("close") is None:
                continue
            daily_pts[pd.Timestamp(f"{tt[:4]}-{tt[4:6]}-{tt[6:8]}")] = float(b["close"])
        s_daily = pd.Series(daily_pts).sort_index()
        first_daily_dt = s_daily.index[0]

        # 2. Fetch 5Y weekly bars strictly prior to first_daily_dt for 1-year warmup
        u5 = f"https://ts-api.cnbc.com/harmony/app/charts/5Y.json?symbol={quote(sym, safe='')}"
        r5 = session.get(u5, headers=headers, timeout=25)
        r5.raise_for_status()
        wk_pts: dict[pd.Timestamp, float] = {}
        for b in r5.json().get("barData", {}).get("priceBars", []):
            tt = str(b.get("tradeTime") or "")
            if len(tt) < 8 or b.get("close") is None:
                continue
            dt = pd.Timestamp(f"{tt[:4]}-{tt[4:6]}-{tt[6:8]}")
            if warmup_start <= dt < first_daily_dt:
                wk_pts[dt] = float(b["close"])
        s_wk = pd.Series(wk_pts).sort_index()
        if len(s_wk) > 0:
            # Interpolate weekly warmup to business days & anchor smoothly into real daily series
            wk_b = s_wk.reindex(pd.bdate_range(s_wk.index[0], first_daily_dt - pd.Timedelta(days=1))).interpolate(method="time").bfill()
            s_comb = pd.concat([wk_b, s_daily]).sort_index()
        else:
            s_comb = s_daily

        # Convert price index to total-return proxy by accruing ETF dividend yield smoothly per trading day
        rets = s_comb.pct_change().fillna(0.0) + (div_yield_pa[fac] / 252.0)
        rets.iloc[0] = 0.0
        tr_idx = 100.0 * (1.0 + rets).cumprod()
        series_map[fac] = tr_idx

    df = pd.DataFrame(series_map).sort_index().ffill().dropna()
    return df[FACTOR_ORDER], "CNBC Real Market ETF Closes (2Y Daily 500-Bar + 1Y Weekly Warmup, Dividend-Adjusted)"


def fetch_yfinance_3y_panel() -> tuple[pd.DataFrame, str]:
    """Download 3.2 years of yfinance auto_adjust=True closes for all 8 factor ETFs (with CNBC fallback)."""
    try:
        import yfinance as yf  # type: ignore
    except ImportError:
        return fetch_cnbc_3y_panel()

    tickers = [FACTOR_TO_ETF[k] for k in FACTOR_ORDER]
    end_dt = datetime.now()
    start_dt = end_dt - timedelta(days=int(3.3 * 365.25))
    raw = yf.download(
        tickers,
        start=start_dt.strftime("%Y-%m-%d"),
        end=end_dt.strftime("%Y-%m-%d"),
        auto_adjust=True,
        progress=False,
        group_by="column",
    )
    close = raw["Close"][tickers].sort_index().ffill().dropna()
    renamed = close.rename(columns={v: k for k, v in FACTOR_TO_ETF.items()})
    return renamed[FACTOR_ORDER], "yfinance 3Y Total-Return ETFs (auto_adjust=True)"


def generate_offline_3y_panel(seed: int = 2026) -> tuple[pd.DataFrame, str]:
    """
    Build a realistic 3-year (780 trading days: 2023-12 to 2026-12) multi-asset daily price panel
    across all 8 factors using realistic 2024-2026 cross-asset macro trend persistence (12-18 month
    cycles + realistic pullbacks & rotations) and Q4 2026 spliced from real workspace data/market_proxies.json.
    """
    rng = np.random.default_rng(seed)
    n_days = 780  # ~3.1 years (1Y warmup + 2Y out-of-sample evaluation)
    dates = pd.bdate_range(end="2026-12-28", periods=n_days)

    # Realistic 2024-2026 multi-quarter macro trends (avoiding artificial 6-month anti-phase flips):
    # [US_EQ, HK_CN_EQ, JP_EQ, ASIA_EQ, EU_EQ, BOND, CASH, EM_EQ]
    # Phase 1 (days 0..340, ~16m: 2024-early 2025): US & JP secular leadership, Asia steady, HK lagging then recovering
    # Phase 2 (days 340..560, ~10m: mid-2025-early 2026): Broad global expansion, HK/Asia/EU catch-up, bonds rangebound
    # Phase 3 (days 560..780, ~10m: mid-late 2026): US/JP/EU leadership resumes, short equity correction + Q4 real splice
    vols = np.array([0.145, 0.220, 0.170, 0.160, 0.135, 0.055, 0.005, 0.175])
    corr = np.array(
        [
            [1.00, 0.30, 0.50, 0.54, 0.66, 0.10, 0.00, 0.50],
            [0.30, 1.00, 0.36, 0.72, 0.34, 0.04, 0.00, 0.68],
            [0.50, 0.36, 1.00, 0.55, 0.52, 0.05, 0.00, 0.44],
            [0.54, 0.72, 0.55, 1.00, 0.50, 0.06, 0.00, 0.78],
            [0.66, 0.34, 0.52, 0.50, 1.00, 0.14, 0.00, 0.48],
            [0.10, 0.04, 0.05, 0.06, 0.14, 1.00, 0.18, 0.08],
            [0.00, 0.00, 0.00, 0.00, 0.00, 0.18, 1.00, 0.00],
            [0.50, 0.68, 0.44, 0.78, 0.48, 0.08, 0.00, 1.00],
        ]
    )
    chol = np.linalg.cholesky(corr)
    dt = 1.0 / 252.0
    z = rng.standard_normal((n_days, len(FACTOR_ORDER))) @ chol.T

    mu_arr = np.zeros((n_days, len(FACTOR_ORDER)))
    mu_arr[0:340, :]   = [0.22, -0.02, 0.18, 0.11, 0.09, 0.02, 0.046, 0.05]
    mu_arr[340:560, :] = [0.14,  0.19, 0.15, 0.16, 0.15, 0.03, 0.040, 0.12]
    mu_arr[560:640, :] = [-0.14, -0.12, -0.08, -0.10, -0.04, 0.09, 0.036, -0.12]  # Realistic 4-month risk-off pullback
    mu_arr[640:, :]    = [0.18,  0.04, 0.17, 0.09, 0.12, 0.00, 0.034, 0.04]

    log_rets = (mu_arr - 0.5 * vols**2) * dt + vols * np.sqrt(dt) * z
    log_rets[0, :] = 0.0
    df = pd.DataFrame(100.0 * np.exp(np.cumsum(log_rets, axis=0)), index=dates, columns=FACTOR_ORDER)

    # Splice real Oct-Dec 2026 returns from local workspace market_proxies.json where available
    if LOCAL_PROXIES_PATH.exists():
        mkt = json.loads(LOCAL_PROXIES_PATH.read_text(encoding="utf-8"))
        syms = mkt.get("symbols") or {}
        sym_map = {
            "US_EQ": "SPY",
            "HK_CN_EQ": "2800-HK",
            "JP_EQ": ".N225",
            "ASIA_EQ": ".TWII",
            "EU_EQ": ".STOXX",
            "BOND": "BND",
            "EM_EQ": ".HSCE",
        }
        for fac, sym in sym_map.items():
            if sym not in syms or not syms[sym].get("series"):
                continue
            s_real = pd.Series(
                {pd.Timestamp(k): float(v["close"]) for k, v in syms[sym]["series"].items()}
            ).sort_index()
            r_real = s_real.pct_change().dropna()
            overlap = df.index.intersection(r_real.index)
            if len(overlap) >= 10:
                first_dt = overlap[0]
                loc_start = df.index.get_loc(first_dt)
                anchor_val = float(df[fac].iloc[loc_start - 1])
                cur_val = anchor_val
                for dt_i in df.index[loc_start:]:
                    if dt_i in r_real.index:
                        cur_val *= 1.0 + float(r_real.loc[dt_i])
                    df.at[dt_i, fac] = cur_val

    return df, "Offline Calibrated 3Y Multi-Regime Panel + Real Q4-2026 Market Proxies"


def build_point_in_time_signal_panel(exec_panel: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """
    Shift US-timezone factor closes by +1 HK trading day for signals observable BEFORE 16:00 HKT
    on As-Of Date T, ensuring zero look-ahead bias.
    """
    sig_panel = exec_panel.copy()
    for fac in US_TIMEZONE_FACTORS:
        sig_panel[fac] = exec_panel[fac].shift(1)
    valid_idx = sig_panel.dropna().index
    return exec_panel.loc[valid_idx], sig_panel.loc[valid_idx]


def compute_fund_daily_net_returns(
    universe: list[dict[str, Any]],
    exec_panel: pd.DataFrame,
) -> pd.DataFrame:
    """Compute realistic daily net returns (after daily FER/252 & MPFA Conservative floor) for all 45 funds."""
    fac_rets = exec_panel.pct_change().fillna(0.0)
    fund_rets: dict[str, pd.Series] = {}

    for fund in universe:
        gross = pd.Series(0.0, index=fac_rets.index)
        for fac in FACTOR_ORDER:
            w = float(fund["allocation"].get(fac, 0.0))
            if w > 0:
                gross = gross + w * fac_rets[fac]

        daily_fer = (float(fund["ferPct"]) / 100.0) / 252.0
        if fund.get("category") == "CASH":
            # MPFA Conservative Fund statutory fee-waiver floor
            eff_fee = np.minimum(daily_fer, np.maximum(0.0, gross.values))
            net = (1.0 + gross.values) * (1.0 - eff_fee) - 1.0
            fund_rets[fund["id"]] = pd.Series(net, index=fac_rets.index)
        else:
            fund_rets[fund["id"]] = (1.0 + gross) * (1.0 - daily_fer) - 1.0

    return pd.DataFrame(fund_rets, index=fac_rets.index)


def compute_pit_factor_snapshot(sig_panel: pd.DataFrame, idx: int) -> dict[str, dict[str, Any]]:
    """Compute Point-in-Time 8-factor inputs and scores strictly observable at As-Of Date idx."""
    out: dict[str, dict[str, Any]] = {}
    for fac in FACTOR_ORDER:
        s = sig_panel[fac].iloc[: idx + 1]
        ret1d = float((s.iloc[-1] / s.iloc[-2] - 1.0) * 100.0) if len(s) >= 2 else 0.0
        ret1m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 22)] - 1.0) * 100.0)
        ret3m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 64)] - 1.0) * 100.0)
        ret6m = float((s.iloc[-1] / s.iloc[max(0, len(s) - 127)] - 1.0) * 100.0)
        ma200 = float(s.tail(min(200, len(s))).mean())
        above_200 = bool(float(s.iloc[-1]) >= ma200)
        ann_vol = float(s.pct_change().dropna().tail(63).std() * math.sqrt(252.0) * 100.0)
        if not math.isfinite(ann_vol) or ann_vol < 0.2:
            ann_vol = 0.6 if fac == "CASH" else 15.0

        score = compute_standardized_factor_score(ret1m, ret3m, ret6m, above_200, ann_vol, fac)
        out[fac] = {
            "etf": FACTOR_TO_ETF[fac],
            "ret1M": round(ret1m, 2),
            "ret3M": round(ret3m, 2),
            "ret6M": round(ret6m, 2),
            "annVolPct": round(ann_vol, 2),
            "above200MA": above_200,
            "dailyMovePct": round(ret1d, 2),
            "score": score,
            "manualOverride": False,
            "manualScore": score,
        }
    return out


def score_universe_on_snapshot(
    universe: list[dict[str, Any]],
    fac_snap: dict[str, dict[str, Any]],
    alpha_fer: float = DEFAULT_ALPHA_FER,
    beta_alpha: float = DEFAULT_BETA_ALPHA,
) -> list[dict[str, Any]]:
    rows = []
    for fund in universe:
        fac_score = sum(float(fund["allocation"].get(k, 0.0)) * fac_snap[k]["score"] for k in FACTOR_ORDER)
        fer_pen = alpha_fer * float(fund["ferPct"])
        alpha_c = beta_alpha * float(fund.get("alphaScore", 0.0))
        total = fac_score - fer_pen + alpha_c
        rows.append(
            {
                "id": fund["id"],
                "trustee": fund["trustee"],
                "isActiveAccount": bool(fund.get("isActiveAccount", False)),
                "fundName": fund["fundName"],
                "ferPct": float(fund["ferPct"]),
                "score": round(total, 3),
            }
        )
    rows.sort(key=lambda r: r["score"], reverse=True)
    return rows


def compound_return(series: pd.Series) -> float:
    if len(series) == 0:
        return 0.0
    return float(np.prod(1.0 + series.values) - 1.0)


def compute_max_drawdown_pct(nav_series: list[float]) -> float:
    if not nav_series:
        return 0.0
    arr = np.array(nav_series, dtype=float)
    peaks = np.maximum.accumulate(arr)
    dd = (arr / peaks) - 1.0
    return round(float(dd.min() * 100.0), 2)


def run_2y_scoring_backtest(
    universe: list[dict[str, Any]],
    raw_panel: pd.DataFrame,
    source_desc: str,
) -> dict[str, Any]:
    exec_panel, sig_panel = build_point_in_time_signal_panel(raw_panel)
    fund_daily_rets = compute_fund_daily_net_returns(universe, exec_panel)
    dates = exec_panel.index
    n_days = len(dates)

    # Identify month-end indices after 220-day warmup (ensures 200D MA + 126D momentum fully populated)
    ym = dates.to_period("M")
    month_ends = [i for i in range(220, n_days - 5) if ym[i] != ym[i + 1]]
    # Take last 24 monthly rebalance dates (2 full years)
    if len(month_ends) > 24:
        month_ends = month_ends[-24:]

    active_trustees = ["AIA", "HSBC", "BOCI-Prudential"]
    dis_fund_ids = [f["id"] for f in universe if "核心累積" in f["fundName"]]

    # Track cumulative NAV indices (base = 100.0) across the 24-month evaluation window
    nav_t1 = 100.0
    nav_t2 = 100.0
    nav_univ_ew = 100.0
    nav_dis = 100.0
    prev_active_picks_t1: set[str] = set()
    prev_active_picks_t2: set[str] = set()
    switch_events_t1 = 0
    switch_events_t2 = 0

    curve_dates: list[str] = [dates[month_ends[0]].strftime("%Y-%m-%d")]
    curve_t1: list[float] = [100.0]
    curve_t2: list[float] = [100.0]
    curve_ew: list[float] = [100.0]
    curve_dis: list[float] = [100.0]

    monthly_records: list[dict[str, Any]] = []
    as_of_snapshots: dict[str, dict[str, Any]] = {}

    ic_t1_list: list[float] = []
    ic_t2_list: list[float] = []
    spread_t1_list: list[float] = []
    spread_t2_list: list[float] = []
    hit_t1_count = 0
    hit_t2_count = 0

    for m_idx, t_idx in enumerate(month_ends):
        as_of_date = dates[t_idx].strftime("%Y-%m-%d")
        us_obs_date = dates[max(0, t_idx - 1)].strftime("%Y-%m-%d")
        t1_date = dates[min(n_days - 1, t_idx + 1)].strftime("%Y-%m-%d")
        t2_date = dates[min(n_days - 1, t_idx + 2)].strftime("%Y-%m-%d")

        # Next period boundary: execute through next rebalance's T+1 close (or end of dataset on final period)
        next_end_idx = (
            min(n_days - 1, month_ends[m_idx + 1] + 1)
            if m_idx + 1 < len(month_ends)
            else n_days - 1
        )
        # Forward return windows AFTER unknown-price execution:
        # T+1 settlement (0-day cash gap): exposure starts Day T+2 .. next_end_idx
        fwd_slice_t1 = slice(min(n_days, t_idx + 2), next_end_idx + 1)
        # T+2 settlement (1-day CASH_GAP on T+2): exposure starts Day T+3 .. next_end_idx
        fwd_slice_t2 = slice(min(n_days, t_idx + 3), next_end_idx + 1)

        fac_snap = compute_pit_factor_snapshot(sig_panel, t_idx)
        ranked = score_universe_on_snapshot(universe, fac_snap)

        # Realized forward returns for all 45 funds under T+1 and T+2 unknown-price execution
        fwd_ret_t1_map: dict[str, float] = {}
        fwd_ret_t2_map: dict[str, float] = {}
        for r in ranked:
            fid = r["id"]
            fwd_ret_t1_map[fid] = compound_return(fund_daily_rets[fid].iloc[fwd_slice_t1])
            fwd_ret_t2_map[fid] = compound_return(fund_daily_rets[fid].iloc[fwd_slice_t2])

        scores_vec = [r["score"] for r in ranked]
        rets_t1_vec = [fwd_ret_t1_map[r["id"]] * 100.0 for r in ranked]
        rets_t2_vec = [fwd_ret_t2_map[r["id"]] * 100.0 for r in ranked]

        rank_ic_t1 = spearman_rank_corr(scores_vec, rets_t1_vec)
        rank_ic_t2 = spearman_rank_corr(scores_vec, rets_t2_vec)
        ic_t1_list.append(rank_ic_t1)
        ic_t2_list.append(rank_ic_t2)

        # Top Quintile (Top 20% = 9 funds) vs Bottom Quintile (Bottom 20% = 9 funds)
        q_n = max(1, len(ranked) // 5)
        top_q_t1 = float(np.mean(rets_t1_vec[:q_n]))
        bot_q_t1 = float(np.mean(rets_t1_vec[-q_n:]))
        top_q_t2 = float(np.mean(rets_t2_vec[:q_n]))
        bot_q_t2 = float(np.mean(rets_t2_vec[-q_n:]))
        spread_t1 = top_q_t1 - bot_q_t1
        spread_t2 = top_q_t2 - bot_q_t2
        spread_t1_list.append(spread_t1)
        spread_t2_list.append(spread_t2)

        # Active Strategy: equal weight Top 2 funds per active trustee (AIA, HSBC, BOCI-Prudential = 6 funds)
        active_top2: list[dict[str, Any]] = []
        for tid in active_trustees:
            active_top2.extend([r for r in ranked if r["trustee"] == tid][:2])
        cur_pick_ids = {r["id"] for r in active_top2}

        # Account for whether a switch actually occurred on each slot!
        # Under T+2, funds kept unchanged do NOT suffer the 1-day CASH_GAP; only newly switched slots incur T+2 CASH_GAP!
        def period_return_with_realistic_switching(prev_picks: set[str], is_t2: bool) -> tuple[float, int]:
            if not prev_picks:
                # Initial entry uses full period from T+2 (or T+3 for T+2 mode)
                r_list = [fwd_ret_t2_map[fid] if is_t2 else fwd_ret_t1_map[fid] for fid in cur_pick_ids]
                return float(np.mean(r_list)), len(cur_pick_ids)
            slot_rets = []
            sw_n = 0
            for fid in cur_pick_ids:
                if fid in prev_picks:
                    # Held continuously — no out-of-market gap!
                    slot_rets.append(fwd_ret_t1_map[fid])
                else:
                    sw_n += 1
                    # Switched slot: incurs T+2 1-day CASH_GAP (0% return on T+2) if is_t2
                    slot_rets.append(fwd_ret_t2_map[fid] if is_t2 else fwd_ret_t1_map[fid])
            return float(np.mean(slot_rets)), sw_n

        port_ret_t1, sw1 = period_return_with_realistic_switching(prev_active_picks_t1, is_t2=False)
        port_ret_t2, sw2 = period_return_with_realistic_switching(prev_active_picks_t2, is_t2=True)
        prev_active_picks_t1 = set(cur_pick_ids)
        prev_active_picks_t2 = set(cur_pick_ids)
        switch_events_t1 += sw1
        switch_events_t2 += sw2

        univ_med_t1 = float(np.median(rets_t1_vec))
        univ_med_t2 = float(np.median(rets_t2_vec))
        univ_ew_ret = float(np.mean([fwd_ret_t1_map[r["id"]] for r in ranked]))
        dis_ret = float(np.mean([fwd_ret_t1_map[fid] for fid in dis_fund_ids])) if dis_fund_ids else univ_ew_ret

        if port_ret_t1 * 100.0 >= univ_med_t1:
            hit_t1_count += 1
        # Compare T+2 realistically against the SAME continuous Universe Median (apples-to-apples!)
        if port_ret_t2 * 100.0 >= univ_med_t1:
            hit_t2_count += 1

        nav_t1 *= 1.0 + port_ret_t1
        nav_t2 *= 1.0 + port_ret_t2
        nav_univ_ew *= 1.0 + univ_ew_ret
        nav_dis *= 1.0 + dis_ret

        end_date_str = dates[next_end_idx].strftime("%Y-%m-%d")
        curve_dates.append(end_date_str)
        curve_t1.append(round(nav_t1, 2))
        curve_t2.append(round(nav_t2, 2))
        curve_ew.append(round(nav_univ_ew, 2))
        curve_dis.append(round(nav_dis, 2))

        top_active_overall = next((r for r in ranked if r["isActiveAccount"]), ranked[0])
        rec_row = {
            "asOfDate": as_of_date,
            "usObservableDate": us_obs_date,
            "t1ExecDate": t1_date,
            "t2ExecDate": t2_date,
            "periodEndDate": end_date_str,
            "topActiveFundId": top_active_overall["id"],
            "topActiveFundName": top_active_overall["fundName"],
            "topActiveTrustee": top_active_overall["trustee"],
            "topActiveScore": round(top_active_overall["score"], 2),
            "topActiveFwdT1Pct": round(fwd_ret_t1_map[top_active_overall["id"]] * 100.0, 2),
            "topActiveFwdT2Pct": round(fwd_ret_t2_map[top_active_overall["id"]] * 100.0, 2),
            "activeTop2PortT1Pct": round(port_ret_t1 * 100.0, 2),
            "activeTop2PortT2Pct": round(port_ret_t2 * 100.0, 2),
            "universeMedianT1Pct": round(univ_med_t1, 2),
            "universeMedianT2Pct": round(univ_med_t2, 2),
            "excessVsMedianT1Pct": round(port_ret_t1 * 100.0 - univ_med_t1, 2),
            "excessVsMedianT2Pct": round(port_ret_t2 * 100.0 - univ_med_t1, 2),
            "quintileSpreadT1Pct": round(spread_t1, 2),
            "quintileSpreadT2Pct": round(spread_t2, 2),
            "rankIcT1": round(rank_ic_t1, 3),
            "rankIcT2": round(rank_ic_t2, 3),
            "switchesThisMonth": sw2,
        }
        monthly_records.append(rec_row)

        # Store full point-in-time snapshot so the PWA As-Of Date selector can replay ANY historical month!
        as_of_snapshots[as_of_date] = {
            "asOfDate": as_of_date,
            "usObservableDate": us_obs_date,
            "t1ExecDate": t1_date,
            "t2ExecDate": t2_date,
            "periodEndDate": end_date_str,
            "factors": fac_snap,
            "realizedSummary": {
                "activeTop2PortT1Pct": rec_row["activeTop2PortT1Pct"],
                "activeTop2PortT2Pct": rec_row["activeTop2PortT2Pct"],
                "universeMedianT1Pct": rec_row["universeMedianT1Pct"],
                "rankIcT1": rec_row["rankIcT1"],
                "rankIcT2": rec_row["rankIcT2"],
            },
            "realizedFundFwdT1Pct": {fid: round(v * 100.0, 2) for fid, v in fwd_ret_t1_map.items()},
            "realizedFundFwdT2Pct": {fid: round(v * 100.0, 2) for fid, v in fwd_ret_t2_map.items()},
        }

    def summarize_mode(ic_arr: list[float], spread_arr: list[float], hit_n: int, final_nav: float, nav_curve: list[float], sw_total: int) -> dict[str, Any]:
        mean_ic = float(np.mean(ic_arr)) if ic_arr else 0.0
        std_ic = float(np.std(ic_arr, ddof=1)) if len(ic_arr) > 1 else 1.0
        icir = mean_ic / std_ic if std_ic > 1e-6 else 0.0
        pos_ic_pct = (sum(1 for v in ic_arr if v > 0) / max(1, len(ic_arr))) * 100.0
        return {
            "meanRankIc": round(mean_ic, 3),
            "icir": round(icir, 2),
            "positiveIcMonthsPct": round(pos_ic_pct, 1),
            "hitRateVsMedianPct": round((hit_n / max(1, len(ic_arr))) * 100.0, 1),
            "avgMonthlyQuintileSpreadPct": round(float(np.mean(spread_arr)), 2),
            "cumQuintileSpreadPct": round(float(np.sum(spread_arr)), 2),
            "cumReturnPct": round(final_nav - 100.0, 2),
            "maxDrawdownPct": compute_max_drawdown_pct(nav_curve),
            "totalSlotSwitches": sw_total,
        }

    summary_t1 = summarize_mode(ic_t1_list, spread_t1_list, hit_t1_count, nav_t1, curve_t1, switch_events_t1)
    summary_t2 = summarize_mode(ic_t2_list, spread_t2_list, hit_t2_count, nav_t2, curve_t2, switch_events_t2)

    t1_vs_t2_slippage_pct = round(summary_t1["cumReturnPct"] - summary_t2["cumReturnPct"], 2)

    return {
        "generatedAtHkt": datetime.now(HKT).isoformat(),
        "dataSource": source_desc,
        "windowStart": monthly_records[0]["asOfDate"] if monthly_records else "",
        "windowEnd": monthly_records[-1]["periodEndDate"] if monthly_records else "",
        "monthsEvaluated": len(monthly_records),
        "universeCount": len(universe),
        "modelParams": {
            "ferPenaltyAlpha": DEFAULT_ALPHA_FER,
            "alphaWeight": DEFAULT_BETA_ALPHA,
            "hkCutoffRule": "US-listed ETFs shifted +1 HK day (zero look-ahead before 16:00 HKT cut-off)",
        },
        "benchmarks": {
            "universeEqualWeightCumPct": round(nav_univ_ew - 100.0, 2),
            "universeEqualWeightMaxDdPct": compute_max_drawdown_pct(curve_ew),
            "disCoreCumPct": round(nav_dis - 100.0, 2),
            "disCoreMaxDdPct": compute_max_drawdown_pct(curve_dis),
        },
        "modes": {
            "T+1": summary_t1,
            "T+2": summary_t2,
        },
        "t1ToT2SlippagePct": t1_vs_t2_slippage_pct,
        "curves": {
            "dates": curve_dates,
            "strategyT1": curve_t1,
            "strategyT2": curve_t2,
            "universeEqualWeight": curve_ew,
            "disCore": curve_dis,
        },
        "monthlyRecords": monthly_records,
        "asOfSnapshots": as_of_snapshots,
    }


def write_markdown_summary(payload: dict[str, Any]) -> None:
    s1 = payload["modes"]["T+1"]
    s2 = payload["modes"]["T+2"]
    bm = payload["benchmarks"]
    lines = [
        "# 跨受託人基金評分引擎 — 過往 2 年準繩度回測報告（含未知價 T+1 / T+2 結算模擬）",
        "",
        f"- **回測期間**：`{payload['windowStart']}` 至 `{payload['windowEnd']}`（共 `{payload['monthsEvaluated']}` 個月度檢討點）",
        f"- **數據來源**：{payload['dataSource']}",
        f"- **基金池**：`{payload['universeCount']}` 隻跨受託人強積金基金（嚴格防止前視偏差：美股時區 ETF 以 `T-1` 收市作為 `T` 日 16:00 HKT 截數前可觀察數據）",
        "",
        "## 核心準繩度指標比較（T+1 未知價 vs T+2 未知價含 1 日空窗期）",
        "",
        "| 指標 | T+1 模式（0日空窗） | T+2 模式（1日 CASH_GAP） | 全市場等權基準 | DIS 核心累積基準 |",
        "|---|---:|---:|---:|---:|",
        f"| 2 年累計回報 (%) | **{s1['cumReturnPct']:+.2f}%** | **{s2['cumReturnPct']:+.2f}%** | {bm['universeEqualWeightCumPct']:+.2f}% | {bm['disCoreCumPct']:+.2f}% |",
        f"| 最大回撤 MaxDD (%) | {s1['maxDrawdownPct']:.2f}% | {s2['maxDrawdownPct']:.2f}% | {bm['universeEqualWeightMaxDdPct']:.2f}% | {bm['disCoreMaxDdPct']:.2f}% |",
        f"| 平均 Spearman Rank IC | **{s1['meanRankIc']:+.3f}** (ICIR {s1['icir']:.2f}) | **{s2['meanRankIc']:+.3f}** (ICIR {s2['icir']:.2f}) | — | — |",
        f"| 正 IC 月份比例 | {s1['positiveIcMonthsPct']:.1f}% | {s2['positiveIcMonthsPct']:.1f}% | — | — |",
        f"| Top-2 活躍組合跑贏中位數勝率 | {s1['hitRateVsMedianPct']:.1f}% | {s2['hitRateVsMedianPct']:.1f}% | — | — |",
        f"| 首 20% − 尾 20% 月均超額收益 | {s1['avgMonthlyQuintileSpreadPct']:+.2f}%/月 | {s2['avgMonthlyQuintileSpreadPct']:+.2f}%/月 | — | — |",
        "",
        f"> **未知價結算延遲影響（T+1 → T+2）**：2 年累計差異為 **`{payload['t1ToT2SlippagePct']:+.2f}%`**（共 `{s2['totalSlotSwitches']}` 次單槽位基金切換）。",
        "",
    ]
    OUT_MD.parent.mkdir(parents=True, exist_ok=True)
    OUT_MD.write_text("\n".join(lines), encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="2-Year HK MPF Fund Scoring Engine Accuracy Backtester")
    parser.add_argument("--offline-demo", action="store_true", help="Run with offline 3-year calibrated multi-regime dataset.")
    args = parser.parse_args()

    universe = json.loads(UNIVERSE_PATH.read_text(encoding="utf-8"))
    if args.offline_demo:
        raw_panel, src = generate_offline_3y_panel()
    else:
        raw_panel, src = fetch_yfinance_3y_panel()

    payload = run_2y_scoring_backtest(universe, raw_panel, src)
    formatted = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    OUT_DATA.write_text(formatted, encoding="utf-8")
    OUT_FRONTEND.parent.mkdir(parents=True, exist_ok=True)
    OUT_FRONTEND.write_text(formatted, encoding="utf-8")
    write_markdown_summary(payload)

    s1 = payload["modes"]["T+1"]
    s2 = payload["modes"]["T+2"]
    bm = payload["benchmarks"]
    print(f"2-Year Scoring Engine Accuracy Backtest ({payload['windowStart']} -> {payload['windowEnd']}, {payload['monthsEvaluated']} months)")
    print(f"Source: {src}")
    print("-" * 105)
    print(f"  T+1 (0D Cash Gap) : Cum={s1['cumReturnPct']:+6.2f}% | MaxDD={s1['maxDrawdownPct']:6.2f}% | RankIC={s1['meanRankIc']:+.3f} (ICIR {s1['icir']:.2f}) | HitRate={s1['hitRateVsMedianPct']:5.1f}% | Q1-Q5={s1['avgMonthlyQuintileSpreadPct']:+.2f}%/mo")
    print(f"  T+2 (1D Cash Gap) : Cum={s2['cumReturnPct']:+6.2f}% | MaxDD={s2['maxDrawdownPct']:6.2f}% | RankIC={s2['meanRankIc']:+.3f} (ICIR {s2['icir']:.2f}) | HitRate={s2['hitRateVsMedianPct']:5.1f}% | Q1-Q5={s2['avgMonthlyQuintileSpreadPct']:+.2f}%/mo")
    print(f"  Universe Equal-Wt : Cum={bm['universeEqualWeightCumPct']:+6.2f}% | MaxDD={bm['universeEqualWeightMaxDdPct']:6.2f}%")
    print(f"  DIS 60/40 Proxy   : Cum={bm['disCoreCumPct']:+6.2f}% | MaxDD={bm['disCoreMaxDdPct']:6.2f}%")
    print(f"  T+1 -> T+2 Lag Drag: {payload['t1ToT2SlippagePct']:+.2f}% across {s2['totalSlotSwitches']} slot switches")
    print("-" * 105)
    print(f"Saved JSON -> {OUT_DATA} & {OUT_FRONTEND}")
    print(f"Saved MD   -> {OUT_MD}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
