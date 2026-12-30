#!/usr/bin/env python3
"""
Hong Kong MPF Multi-Asset Quantitative Backtesting Engine (v2 Hardened).

Key Enhancements from v2 Audit:
  1) Configurable Out-of-Market Gap Sensitivity: runs 0-day, 1-day, and 2-day CASH_GAP
     sensitivity comparison across all active switching strategies.
  2) MPFA Conservative Fund Statutory Fee-Waiver Floor: models HK MPFA rules where
     administrative/FER fees on MPF Conservative Funds (SHV proxy) cannot drive net
     yield negative during near-zero rate regimes.
  3) Explicit HK-Calendar Cut-Off Alignment (Zero Look-Ahead Bias):
     US ETF closes (SPY, EWJ, AAXJ, AGG, SHV) settle at ~04:00-05:00 HKT the next morning,
     so signals evaluated on HK date T use US prices strictly available BEFORE 16:00 HKT on
     date T (i.e., US prior trading-day close T-1 for US-listed ETFs, and HK same-day close T
     for 2800.HK — completely eliminating US/HK cross-timezone look-ahead bias!).
  4) Benchmark Coverage:
     - 200-Day MA Trend Following (SPY vs SHV)
     - Multi-Asset Dual Momentum (4 Eq + AGG/SHV)
     - 60/40 DIS Core Accumulation Benchmark (60% SPY / 40% AGG, quarterly rebalanced, 0.79% FER)
     - Buy & Hold SPY Reference

Usage:
    python3 scripts/mpf_multi_asset_backtest.py                # Live yfinance 11-year fetch
    python3 scripts/mpf_multi_asset_backtest.py --offline-demo # Offline calibrated 11-year simulation
"""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Callable

import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent
REPORT_DIR = BASE_DIR / "reports"

TICKERS = ["SPY", "2800.HK", "EWJ", "AAXJ", "AGG", "SHV"]
US_LISTED_TICKERS = ["SPY", "EWJ", "AAXJ", "AGG", "SHV"]
EQUITY_TICKERS = ["SPY", "2800.HK", "EWJ", "AAXJ"]

# Realistic HK MPF Annual Fund Expense Ratio (FER) mapped to each proxy ETF
MPF_FER_ANNUAL: dict[str, float] = {
    "SPY": 0.0083,      # Index US Equity (e.g. AIA 3G / HSBC NA)
    "2800.HK": 0.0086,  # Index HK Equity (e.g. AIA 3F / HSBC HSI)
    "EWJ": 0.0155,      # Japan Equity (e.g. BOCI / Manulife)
    "AAXJ": 0.0148,     # Asia ex-Japan Equity (e.g. HSBC / AIA)
    "AGG": 0.0095,      # Global Bond
    "SHV": 0.0078,      # MPF Conservative Fund (subject to MPFA fee-waiver floor)
    "DIS_60_40": 0.0079,# Statutory DIS Core Accumulation Fund FER cap (~0.79%)
    "CASH_GAP": 0.0000, # Out-of-market switching gap: 0% return, 0% fee
}

INITIAL_CAPITAL_HKD = 500_000.0
MONTHLY_DCA_HKD = 3_000.0
WARMUP_TRADING_DAYS = 252
MOMENTUM_LOOKBACK_DAYS = 126
MA_LOOKBACK_DAYS = 200


@dataclass
class BacktestResult:
    name: str
    gap_days: int
    total_invested: float
    final_net_value: float
    net_profit: float
    net_profit_pct: float
    total_fees_paid: float
    fees_waived_shv: float
    twr_cagr_pct: float
    twr_max_drawdown_pct: float
    switch_count: int
    cash_gap_days: int
    equity_curve: pd.Series
    invested_curve: pd.Series
    twr_index: pd.Series


def fetch_yfinance_prices(years: int = 11) -> pd.DataFrame:
    """Download 11 years of total-return (auto_adjust=True) daily prices via yfinance."""
    try:
        import yfinance as yf  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "yfinance is not installed. Run `pip install -r scripts/requirements.txt` "
            "or run with `--offline-demo` for offline verification."
        ) from exc

    end_dt = datetime.now()
    start_dt = end_dt - timedelta(days=int(years * 365.25) + 25)
    raw = yf.download(
        TICKERS,
        start=start_dt.strftime("%Y-%m-%d"),
        end=end_dt.strftime("%Y-%m-%d"),
        auto_adjust=True,
        progress=False,
        group_by="column",
    )
    if isinstance(raw.columns, pd.MultiIndex):
        close = raw["Close"][TICKERS].copy()
    else:
        close = raw[TICKERS].copy()

    close = close.sort_index().ffill().dropna()
    if len(close) < WARMUP_TRADING_DAYS + 252:
        raise ValueError(f"Insufficient price history returned ({len(close)} rows).")
    return close


def align_to_hk_signal_prices(raw_prices: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """
    Separate execution prices (actual market NAV dates) from HK 16:00 cut-off observable signal prices.
    - At HK date T 16:00 cut-off:
      * 2800.HK closes at 16:00 HKT on date T (same-day observable).
      * US-listed ETFs (SPY, EWJ, AAXJ, AGG, SHV) close at 04:00/05:00 HKT the NEXT morning,
        so only US date T-1 close is observable before HK 16:00 on date T!
    This guarantees zero US/HK cross-timezone look-ahead bias.
    """
    exec_prices = raw_prices.sort_index().ffill().dropna()
    signal_prices = exec_prices.copy()
    for col in US_LISTED_TICKERS:
        if col in signal_prices.columns:
            signal_prices[col] = exec_prices[col].shift(1)
    # Trim the first row where shifted US prices are NaN
    valid_idx = signal_prices.dropna().index
    return exec_prices.loc[valid_idx], signal_prices.loc[valid_idx]


def generate_offline_demo_prices(years: int = 11, seed: int = 42) -> pd.DataFrame:
    """
    Generate deterministic, realistic 11-year correlated daily ETF total-return series
    including a low-rate ZIRP period (to verify MPFA Conservative fee-waiver floor) and a bear market.
    """
    rng = np.random.default_rng(seed)
    n_days = years * 252
    dates = pd.bdate_range(end="2026-12-24", periods=n_days)

    mu = np.array([0.115, 0.045, 0.075, 0.065, 0.028, 0.028])
    vol = np.array([0.175, 0.245, 0.190, 0.205, 0.062, 0.004])

    corr = np.array(
        [
            [1.00, 0.42, 0.58, 0.62, 0.12, 0.00],
            [0.42, 1.00, 0.48, 0.82, 0.05, 0.00],
            [0.58, 0.48, 1.00, 0.64, 0.08, 0.00],
            [0.62, 0.82, 0.64, 1.00, 0.06, 0.00],
            [0.12, 0.05, 0.08, 0.06, 1.00, 0.20],
            [0.00, 0.00, 0.00, 0.00, 0.20, 1.00],
        ]
    )
    chol = np.linalg.cholesky(corr)
    dt = 1.0 / 252.0
    z = rng.standard_normal((n_days, len(TICKERS))) @ chol.T

    # Simulate ZIRP era in first 3 years (SHV gross return ~0.15% p.a. -> tests MPFA fee waiver!)
    mu_matrix = np.tile(mu, (n_days, 1))
    mu_matrix[: 3 * 252, 5] = 0.0015

    # Inject a realistic multi-quarter equity bear market around years 5-6
    bear_slice = slice(int(n_days * 0.48), int(n_days * 0.56))
    regime_adj = np.zeros_like(z)
    regime_adj[bear_slice, 0:4] = -0.0022
    regime_adj[bear_slice, 4] = 0.0005

    log_rets = (mu_matrix - 0.5 * vol**2) * dt + vol * np.sqrt(dt) * z + regime_adj
    log_rets[0, :] = 0.0
    prices = 100.0 * np.exp(np.cumsum(log_rets, axis=0))
    return pd.DataFrame(prices, index=dates, columns=TICKERS)


def signal_ma200_spy(sig_prices: pd.DataFrame, idx: int) -> str:
    """Strategy 1: 200-Day MA Trend Following (SPY vs SHV) using HK-observable signal prices."""
    spy_window = sig_prices["SPY"].iloc[idx - MA_LOOKBACK_DAYS + 1 : idx + 1]
    return "SPY" if float(sig_prices["SPY"].iloc[idx]) > float(spy_window.mean()) else "SHV"


def signal_dual_momentum(sig_prices: pd.DataFrame, idx: int) -> str:
    """Strategy 2: Multi-Asset Dual Momentum using HK-observable signal prices."""
    rets_126 = sig_prices.iloc[idx] / sig_prices.iloc[idx - MOMENTUM_LOOKBACK_DAYS] - 1.0
    best_eq = max(EQUITY_TICKERS, key=lambda t: float(rets_126[t]))
    if float(rets_126[best_eq]) > float(rets_126["SHV"]):
        return best_eq
    return "AGG" if float(rets_126["AGG"]) > float(rets_126["SHV"]) else "SHV"


def signal_buy_hold_spy(_sig_prices: pd.DataFrame, _idx: int) -> str:
    return "SPY"


def apply_daily_fer_with_mpfa_floor(
    asset: str,
    gross_ret: float,
    portfolio_val: float,
) -> tuple[float, float, float, float]:
    """
    Compute post-market & post-FER portfolio value with MPFA Conservative Fund statutory fee-waiver floor.
    Under HK MPFA rules, Conservative Fund administrative/FER fees cannot push net return below the
    Prescribed Savings Rate (~0% in ZIRP years). We floor net daily return on SHV at min(gross_ret, 0.0)
    when gross_ret <= 0, and never deduct fee exceeding positive gross return on SHV.
    Returns: (new_portfolio_val, fee_paid, fee_waived, net_day_factor)
    """
    if asset == "CASH_GAP":
        return portfolio_val, 0.0, 0.0, 1.0

    sched_fee_rate = MPF_FER_ANNUAL[asset] / 252.0
    val_after_mkt = portfolio_val * (1.0 + gross_ret)
    sched_fee = val_after_mkt * sched_fee_rate

    if asset == "SHV":
        # MPFA Conservative Fund fee-waiver protection: only collect fee up to positive daily yield surplus
        max_collectible_rate = max(0.0, gross_ret)
        eff_fee_rate = min(sched_fee_rate, max_collectible_rate)
        fee_paid = val_after_mkt * eff_fee_rate
        fee_waived = max(0.0, sched_fee - fee_paid)
    else:
        eff_fee_rate = sched_fee_rate
        fee_paid = sched_fee
        fee_waived = 0.0

    new_val = val_after_mkt - fee_paid
    net_day_factor = (1.0 + gross_ret) * (1.0 - eff_fee_rate)
    return new_val, fee_paid, fee_waived, net_day_factor


def run_mpf_strategy(
    name: str,
    exec_prices: pd.DataFrame,
    sig_prices: pd.DataFrame,
    signal_fn: Callable[[pd.DataFrame, int], str],
    gap_days: int = 1,
    initial_capital: float = INITIAL_CAPITAL_HKD,
    monthly_dca: float = MONTHLY_DCA_HKD,
    warmup_days: int = WARMUP_TRADING_DAYS,
) -> BacktestResult:
    """
    Execute day-by-day MPF simulation with configurable CASH_GAP length (0, 1, or 2 trading days).
      - Signal evaluated at Month-End HK Day T (using strictly HK-observable sig_prices)
      - Day T+1: Redemption settles in old fund (T+1 execution)
      - Next `gap_days` trading days: CASH_GAP state (0% return, 0% fee)
        * gap_days=0 -> Back-to-back switch (new fund exposure starts Day T+2)
        * gap_days=1 -> Standard 1-day out-of-market gap (CASH_GAP on Day T+2, new fund starts T+3)
        * gap_days=2 -> Cross-manager 2-day gap (CASH_GAP on T+2 & T+3, new fund starts T+4)
    """
    daily_rets = exec_prices.pct_change().fillna(0.0)
    dates = exec_prices.index
    n_total = len(dates)

    ym = dates.to_period("M")
    is_month_end = np.array([i == n_total - 1 or ym[i] != ym[i + 1] for i in range(n_total)])
    is_month_start = np.array([i == 0 or ym[i] != ym[i - 1] for i in range(n_total)])

    eval_start = warmup_days
    current_asset = signal_fn(sig_prices, eval_start - 1)
    pending_target: str | None = None
    redemption_lag_left = 0  # 1 day (T+1) still in old fund before redemption close
    gap_days_left = 0        # `gap_days` days in CASH_GAP before re-entering new fund

    portfolio_val = initial_capital
    total_invested = initial_capital
    total_fees_paid = 0.0
    total_fees_waived = 0.0
    switch_count = 0
    cash_gap_days = 0
    twr_nav = 1.0

    eval_dates = dates[eval_start:]
    equity_curve = np.empty(len(eval_dates), dtype=float)
    invested_curve = np.empty(len(eval_dates), dtype=float)
    twr_curve = np.empty(len(eval_dates), dtype=float)

    for k, idx in enumerate(range(eval_start, n_total)):
        if k > 0 and is_month_start[idx]:
            portfolio_val += monthly_dca
            total_invested += monthly_dca

        # Determine active exposure for today
        if pending_target is not None and redemption_lag_left == 0 and gap_days_left > 0:
            active_exposure = "CASH_GAP"
            cash_gap_days += 1
        else:
            active_exposure = current_asset

        gross_ret = 0.0 if active_exposure == "CASH_GAP" else float(daily_rets[active_exposure].iloc[idx])
        portfolio_val, fee_paid, fee_waived, net_day_factor = apply_daily_fer_with_mpfa_floor(
            active_exposure, gross_ret, portfolio_val
        )
        total_fees_paid += fee_paid
        total_fees_waived += fee_waived
        twr_nav *= net_day_factor

        equity_curve[k] = portfolio_val
        invested_curve[k] = total_invested
        twr_curve[k] = twr_nav

        # Advance T+1 redemption / CASH_GAP state machine at day close
        if pending_target is not None:
            if redemption_lag_left > 0:
                redemption_lag_left -= 1
                if redemption_lag_left == 0 and gap_days_left == 0:
                    # 0-day gap back-to-back switch executes at T+1 close
                    current_asset = pending_target
                    pending_target = None
                    switch_count += 1
            elif gap_days_left > 0:
                gap_days_left -= 1
                if gap_days_left == 0:
                    current_asset = pending_target
                    pending_target = None
                    switch_count += 1

        # Evaluate month-end signal at Day T close (HK-observable prices only)
        if is_month_end[idx] and idx < n_total - 1:
            target = signal_fn(sig_prices, idx)
            if target != current_asset and pending_target is None:
                pending_target = target
                redemption_lag_left = 1
                gap_days_left = max(0, gap_days)

    return _finalize_result(
        name=name,
        gap_days=gap_days,
        eval_dates=eval_dates,
        equity_curve=equity_curve,
        invested_curve=invested_curve,
        twr_curve=twr_curve,
        total_invested=total_invested,
        total_fees_paid=total_fees_paid,
        fees_waived_shv=total_fees_waived,
        switch_count=switch_count,
        cash_gap_days=cash_gap_days,
    )


def run_dis_60_40_benchmark(
    exec_prices: pd.DataFrame,
    initial_capital: float = INITIAL_CAPITAL_HKD,
    monthly_dca: float = MONTHLY_DCA_HKD,
    warmup_days: int = WARMUP_TRADING_DAYS,
) -> BacktestResult:
    """Reference Benchmark: 60% SPY / 40% AGG quarterly-rebalanced DIS Core Accumulation proxy (0.79% FER)."""
    daily_rets = exec_prices.pct_change().fillna(0.0)
    dates = exec_prices.index
    n_total = len(dates)
    ym = dates.to_period("M")
    is_month_start = np.array([i == 0 or ym[i] != ym[i - 1] for i in range(n_total)])

    eval_start = warmup_days
    eq_val = initial_capital * 0.60
    bd_val = initial_capital * 0.40
    total_invested = initial_capital
    total_fees_paid = 0.0
    twr_nav = 1.0
    daily_fee_rate = MPF_FER_ANNUAL["DIS_60_40"] / 252.0

    eval_dates = dates[eval_start:]
    equity_curve = np.empty(len(eval_dates), dtype=float)
    invested_curve = np.empty(len(eval_dates), dtype=float)
    twr_curve = np.empty(len(eval_dates), dtype=float)

    for k, idx in enumerate(range(eval_start, n_total)):
        if k > 0 and is_month_start[idx]:
            eq_val += monthly_dca * 0.60
            bd_val += monthly_dca * 0.40
            total_invested += monthly_dca
            # Quarterly rebalance back to 60/40 at start of Jan/Apr/Jul/Oct
            if dates[idx].month in (1, 4, 7, 10):
                tot = eq_val + bd_val
                eq_val = tot * 0.60
                bd_val = tot * 0.40

        pre_tot = eq_val + bd_val
        eq_val *= 1.0 + float(daily_rets["SPY"].iloc[idx])
        bd_val *= 1.0 + float(daily_rets["AGG"].iloc[idx])
        post_mkt = eq_val + bd_val
        gross_ret = (post_mkt / pre_tot) - 1.0 if pre_tot > 0 else 0.0

        fee_today = post_mkt * daily_fee_rate
        eq_val *= 1.0 - daily_fee_rate
        bd_val *= 1.0 - daily_fee_rate
        total_fees_paid += fee_today
        twr_nav *= (1.0 + gross_ret) * (1.0 - daily_fee_rate)

        equity_curve[k] = eq_val + bd_val
        invested_curve[k] = total_invested
        twr_curve[k] = twr_nav

    return _finalize_result(
        name="60/40 DIS Core Accumulation Proxy (0.79% FER)",
        gap_days=0,
        eval_dates=eval_dates,
        equity_curve=equity_curve,
        invested_curve=invested_curve,
        twr_curve=twr_curve,
        total_invested=total_invested,
        total_fees_paid=total_fees_paid,
        fees_waived_shv=0.0,
        switch_count=0,
        cash_gap_days=0,
    )


def _finalize_result(
    name: str,
    gap_days: int,
    eval_dates: pd.DatetimeIndex,
    equity_curve: np.ndarray,
    invested_curve: np.ndarray,
    twr_curve: np.ndarray,
    total_invested: float,
    total_fees_paid: float,
    fees_waived_shv: float,
    switch_count: int,
    cash_gap_days: int,
) -> BacktestResult:
    eq_s = pd.Series(equity_curve, index=eval_dates, name=name)
    inv_s = pd.Series(invested_curve, index=eval_dates, name="Total Invested")
    twr_s = pd.Series(twr_curve, index=eval_dates, name=f"{name} TWR")

    running_peak = twr_s.cummax()
    twr_max_dd_pct = float(((twr_s / running_peak) - 1.0).min() * 100.0)
    eval_years = max(0.5, (eval_dates[-1] - eval_dates[0]).days / 365.25)
    twr_cagr_pct = float((twr_s.iloc[-1] ** (1.0 / eval_years) - 1.0) * 100.0)
    final_val = float(equity_curve[-1])
    net_profit = final_val - total_invested

    return BacktestResult(
        name=name,
        gap_days=gap_days,
        total_invested=total_invested,
        final_net_value=final_val,
        net_profit=net_profit,
        net_profit_pct=(net_profit / total_invested) * 100.0,
        total_fees_paid=total_fees_paid,
        fees_waived_shv=fees_waived_shv,
        twr_cagr_pct=twr_cagr_pct,
        twr_max_drawdown_pct=twr_max_dd_pct,
        switch_count=switch_count,
        cash_gap_days=cash_gap_days,
        equity_curve=eq_s,
        invested_curve=inv_s,
        twr_index=twr_s,
    )


def save_growth_curve_chart(results: list[BacktestResult], png_path: Path, svg_fallback_path: Path) -> Path:
    """Plot Portfolio Growth Curves via Matplotlib (falls back cleanly to pure SVG if matplotlib unavailable)."""
    png_path.parent.mkdir(parents=True, exist_ok=True)
    colors = ["#2563eb", "#059669", "#7c3aed", "#64748b"]
    try:
        import matplotlib  # type: ignore

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt  # type: ignore

        fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(12, 8), gridspec_kw={"height_ratios": [3, 1]}, sharex=True)
        for r, col in zip(results, colors):
            ax1.plot(r.equity_curve.index, r.equity_curve.values / 1e6, label=f"{r.name} (Final: HK${r.final_net_value:,.0f})", linewidth=2.0, color=col)
            dd = (r.twr_index / r.twr_index.cummax() - 1.0) * 100.0
            ax2.plot(dd.index, dd.values, label=f"{r.name} (MaxDD: {r.twr_max_drawdown_pct:.1f}%)", linewidth=1.4, color=col)

        inv = results[0].invested_curve
        ax1.plot(inv.index, inv.values / 1e6, linestyle="--", color="#94a3b8", linewidth=1.5, label=f"Total Principal Invested (HK${inv.iloc[-1]:,.0f})")
        ax1.set_title("HK MPF 10-Year Quant Backtest (HK-Cut-Off Aligned, 1D Cash Gap, MPFA Fee-Waiver Floor)")
        ax1.set_ylabel("Portfolio Value (HK$ Millions)")
        ax1.grid(True, alpha=0.3)
        ax1.legend(loc="upper left", fontsize=8.5)

        ax2.set_ylabel("TWR Drawdown (%)")
        ax2.grid(True, alpha=0.3)
        ax2.legend(loc="lower left", fontsize=8)
        plt.tight_layout()
        fig.savefig(png_path, dpi=150)
        plt.close(fig)
        return png_path
    except ImportError:
        w, h, pad_l, pad_r, pad_t, pad_b = 980, 500, 80, 30, 55, 50
        all_vals = [float(r.equity_curve.max()) for r in results] + [float(results[0].invested_curve.max())]
        y_max = max(all_vals) * 1.05
        y_min = min(float(results[0].invested_curve.min()), *(float(r.equity_curve.min()) for r in results)) * 0.95
        n_pts = len(results[0].equity_curve)
        step = max(1, n_pts // 250)

        def to_polyline(series: pd.Series) -> str:
            pts = []
            vals = series.values
            for i in range(0, len(vals), step):
                x = pad_l + (i / max(1, len(vals) - 1)) * (w - pad_l - pad_r)
                y = h - pad_b - ((vals[i] - y_min) / max(1.0, y_max - y_min)) * (h - pad_t - pad_b)
                pts.append(f"{x:.1f},{y:.1f}")
            return " ".join(pts)

        svg_lines = [
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">',
            '<rect width="100%" height="100%" fill="#ffffff"/>',
            f'<text x="{pad_l}" y="28" font-family="sans-serif" font-size="15" font-weight="bold" fill="#0f172a">HK MPF 10Y Quant Backtest (HK Cut-Off Aligned, 1D Cash Gap, MPFA Fee Floor)</text>',
            f'<polyline fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="6,4" points="{to_polyline(results[0].invested_curve)}"/>',
        ]
        for idx, (r, col) in enumerate(zip(results, colors)):
            svg_lines.append(f'<polyline fill="none" stroke="{col}" stroke-width="2.4" points="{to_polyline(r.equity_curve)}"/>')
            ly = 60 + idx * 19
            svg_lines.append(f'<rect x="{pad_l + 10}" y="{ly - 9}" width="14" height="4" fill="{col}"/>')
            svg_lines.append(
                f'<text x="{pad_l + 30}" y="{ly - 3}" font-family="sans-serif" font-size="11.5" fill="#0f172a">'
                f'{r.name}: HK${r.final_net_value:,.0f} | CAGR {r.twr_cagr_pct:+.1f}% | MaxDD {r.twr_max_drawdown_pct:.1f}% | Sw {r.switch_count}</text>'
            )
        svg_lines.append("</svg>")
        svg_fallback_path.write_text("\n".join(svg_lines), encoding="utf-8")
        return svg_fallback_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Hong Kong MPF Multi-Asset Backtesting Engine (v2)")
    parser.add_argument("--offline-demo", action="store_true", help="Run with deterministic offline 11-year dataset.")
    parser.add_argument("--years", type=int, default=11, help="Total history years (1yr warmup + 10yr eval).")
    args = parser.parse_args()

    if args.offline_demo:
        print("[Offline Demo] Generating calibrated 11-year multi-asset ETF dataset (incl. ZIRP & bear regime)...")
        raw_prices = generate_offline_demo_prices(years=args.years)
        data_source = "Offline Calibrated Multi-Asset Simulation (11Y, HK-Aligned)"
    else:
        print(f"[Live yfinance] Downloading {args.years} years of auto_adjust=True data for {TICKERS}...")
        raw_prices = fetch_yfinance_prices(years=args.years)
        data_source = "yfinance (auto_adjust=True, HK-Aligned)"

    exec_prices, sig_prices = align_to_hk_signal_prices(raw_prices)

    # Primary comparison at standard 1-day CASH_GAP
    res_ma200_1d = run_mpf_strategy("200-Day MA Trend Following (1D Gap)", exec_prices, sig_prices, signal_ma200_spy, gap_days=1)
    res_dual_1d = run_mpf_strategy("Multi-Asset Dual Momentum (1D Gap)", exec_prices, sig_prices, signal_dual_momentum, gap_days=1)
    res_dis_60_40 = run_dis_60_40_benchmark(exec_prices)
    res_bh_spy = run_mpf_strategy("Buy & Hold SPY (Reference)", exec_prices, sig_prices, signal_buy_hold_spy, gap_days=0)

    primary_results = [res_ma200_1d, res_dual_1d, res_dis_60_40, res_bh_spy]

    # Out-of-Market Gap Sensitivity Matrix (0-day / 1-day / 2-day CASH_GAP)
    gap_sensitivity: list[dict[str, object]] = []
    for strat_label, fn in [
        ("200-Day MA Trend Following", signal_ma200_spy),
        ("Multi-Asset Dual Momentum", signal_dual_momentum),
    ]:
        for gd in (0, 1, 2):
            r = run_mpf_strategy(f"{strat_label} ({gd}D Gap)", exec_prices, sig_prices, fn, gap_days=gd)
            gap_sensitivity.append(
                {
                    "strategy": strat_label,
                    "gapDays": gd,
                    "finalNetValueHkd": round(r.final_net_value, 2),
                    "twrCagrPct": round(r.twr_cagr_pct, 2),
                    "twrMaxDrawdownPct": round(r.twr_max_drawdown_pct, 2),
                    "totalFeesPaidHkd": round(r.total_fees_paid, 2),
                    "feesWaivedShvHkd": round(r.fees_waived_shv, 2),
                    "switchCount": r.switch_count,
                    "cashGapDaysTotal": r.cash_gap_days,
                }
            )

    print(f"\nEvaluation Period: {res_ma200_1d.equity_curve.index[0].strftime('%Y-%m-%d')} -> {res_ma200_1d.equity_curve.index[-1].strftime('%Y-%m-%d')} ({len(res_ma200_1d.equity_curve)} HK trading days)")
    print(f"Data Source: {data_source}")
    print("-" * 136)
    print(f"{'Strategy (1-Day Gap Primary)':46s} | {'Invested':>11s} | {'Final Net':>12s} | {'Net Profit':>11s} | {'Fees Paid':>9s} | {'SHV Waived':>10s} | {'TWR CAGR':>8s} | {'MaxDD':>8s} | {'Sw':>3s}")
    print("-" * 136)
    for r in primary_results:
        print(
            f"{r.name:46s} | HK${r.total_invested:8,.0f} | HK${r.final_net_value:9,.0f} | "
            f"HK${r.net_profit:8,.0f} | HK${r.total_fees_paid:6,.0f} | HK${r.fees_waived_shv:7,.0f} | "
            f"{r.twr_cagr_pct:7.2f}% | {r.twr_max_drawdown_pct:7.2f}% | {r.switch_count:3d}"
        )
    print("-" * 136)

    print("\nOut-of-Market Switching Gap Sensitivity (0-Day vs 1-Day vs 2-Day CASH_GAP):")
    print(f"{'Strategy':28s} | {'Gap':>4s} | {'Final Net':>12s} | {'TWR CAGR':>8s} | {'TWR MaxDD':>9s} | {'Switches':>8s} | {'Gap Days':>8s}")
    print("-" * 92)
    for row in gap_sensitivity:
        print(
            f"{row['strategy']:28s} | {row['gapDays']:3d}D | HK${row['finalNetValueHkd']:9,.0f} | "
            f"{row['twrCagrPct']:7.2f}% | {row['twrMaxDrawdownPct']:8.2f}% | {row['switchCount']:8d} | {row['cashGapDaysTotal']:8d}"
        )

    summary_json = {
        "dataSource": data_source,
        "hkCutoffAlignment": "US ETF closes shifted +1 HK day to eliminate cross-timezone look-ahead bias",
        "mpfaConservativeFeeFloor": True,
        "primaryStrategies": [
            {
                "name": r.name,
                "gapDays": r.gap_days,
                "totalInvestedHkd": round(r.total_invested, 2),
                "finalNetValueHkd": round(r.final_net_value, 2),
                "netProfitHkd": round(r.net_profit, 2),
                "netProfitPct": round(r.net_profit_pct, 2),
                "totalFeesPaidHkd": round(r.total_fees_paid, 2),
                "feesWaivedShvHkd": round(r.fees_waived_shv, 2),
                "twrCagrPct": round(r.twr_cagr_pct, 2),
                "twrMaxDrawdownPct": round(r.twr_max_drawdown_pct, 2),
                "switchCount": r.switch_count,
                "cashGapDays": r.cash_gap_days,
            }
            for r in primary_results
        ],
        "gapSensitivity": gap_sensitivity,
    }

    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    summary_path = REPORT_DIR / "mpf_backtest_summary.json"
    summary_path.write_text(json.dumps(summary_json, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    chart_path = save_growth_curve_chart(
        primary_results,
        REPORT_DIR / "mpf_backtest_growth_curve.png",
        REPORT_DIR / "mpf_backtest_growth_curve.svg",
    )
    print(f"\nSaved backtest summary -> {summary_path}")
    print(f"Saved growth curve     -> {chart_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
