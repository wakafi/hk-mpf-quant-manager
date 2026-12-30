#!/usr/bin/env python3
"""AIA MPF - Prime Value Choice daily NAV estimation & auto-calibration engine.

Implements:
1) Daily actual NAV unit prices (from AIA official API)
2) Daily estimated NAV unit prices from published Sep 2026 Fact Sheet asset allocations
3) Daily % change of actual NAV
4) Daily % change of estimated NAV
5) Comparison (3 - 4) with automatic Ridge-prior adaptive calibration when deviation
   exceeds threshold (+/- 1.00% daily) or rolling tracking error is elevated.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"

# Published Sep 2026 Fund Performance Review FERs (% p.a.)
PUBLISHED_FER: dict[str, float] = {
    "NF": 0.79280,
    "NA": 0.79562,
    "3G": 0.82770,
    "3E": 0.91087,
    "3F": 0.85684,
    "83": 0.84391,
    "3D": 0.77866,
    "63": 0.97699,
    "R3": 0.77859,
    "3H": 1.24313,
    "93": 1.46013,
    "L3": 1.69066,
    "E3": 1.66658,
    "D3": 1.67400,
    "N3": 1.66702,
    "53": 1.42489,
    "W3": 1.66986,
    "B3": 1.67439,
    "V3": 1.66719,
    "3J": 0.95000,  # N/A in Sep 2026 review (launched 04/05/2026)
}

FUND_ORDER: list[str] = [
    "NF", "NA",
    "3G", "3E", "3F", "83",
    "3D", "63", "R3",
    "3H", "93",
    "L3", "E3", "D3", "N3", "53",
    "W3", "B3", "V3", "3J",
]


def load_fx_hkd(mkt: dict, dates: pd.DatetimeIndex) -> pd.DataFrame:
    """Build daily currency-to-HKD exchange rate levels aligned to dates (forward-filled)."""
    syms = mkt["symbols"]

    def s_close(sym: str) -> pd.Series:
        s = pd.Series({pd.Timestamp(k): float(v["close"]) for k, v in syms[sym]["series"].items()})
        return s.sort_index()

    usd_hkd = s_close("HKD=")
    raw = {
        "HKD": pd.Series(1.0, index=usd_hkd.index),
        "USD": usd_hkd,
        "EUR": s_close("EUR=") * usd_hkd,
        "GBP": s_close("GBP=") * usd_hkd,
        "AUD": s_close("AUD=") * usd_hkd,
        "JPY": usd_hkd / s_close("JPY="),
        "TWD": usd_hkd / s_close("TWD="),
        "KRW": usd_hkd / s_close("KRW="),
        "CNY": usd_hkd / s_close("CNY="),
        "CHF": usd_hkd / s_close("CHF="),
        "CAD": usd_hkd / s_close("CAD="),
        "INR": usd_hkd / s_close("INR="),
    }
    df = pd.DataFrame(raw).sort_index().ffill().bfill()
    return df.reindex(dates, method="ffill").bfill()


def build_factor_returns(mkt: dict, target_dates: pd.DatetimeIndex) -> pd.DataFrame:
    """Construct HKD-denominated daily simple returns for all market & bond proxies."""
    syms = mkt["symbols"]
    all_idx = pd.DatetimeIndex(
        sorted({pd.Timestamp(d) for sym in syms.values() for d in sym["series"].keys()} | set(target_dates))
    )
    fx = load_fx_hkd(mkt, all_idx)

    def hkd_series(sym: str, ccy: str) -> pd.Series:
        s = pd.Series({pd.Timestamp(k): float(v["close"]) for k, v in syms[sym]["series"].items()}).sort_index()
        s = s.reindex(all_idx).ffill().bfill()
        return s * fx[ccy]

    levels = pd.DataFrame(index=target_dates)

    # Equities in HKD (same-day local closes)
    levels["EQ_US_SPX"] = hkd_series(".SPX", "USD").reindex(target_dates)
    levels["EQ_US_SPY"] = hkd_series("SPY", "USD").reindex(target_dates)
    levels["EQ_US_IXIC"] = hkd_series(".IXIC", "USD").reindex(target_dates)
    levels["EQ_US_XLV"] = hkd_series("XLV", "USD").reindex(target_dates)
    levels["EQ_HK_HSI"] = hkd_series(".HSI", "HKD").reindex(target_dates)
    levels["EQ_HK_2800"] = hkd_series("2800-HK", "HKD").reindex(target_dates)
    levels["EQ_CN_HSCE"] = hkd_series(".HSCE", "HKD").reindex(target_dates)
    levels["EQ_CN_CSI300"] = hkd_series(".CSI300", "CNY").reindex(target_dates)
    levels["EQ_HK_TECH"] = hkd_series(".HSTECH", "HKD").reindex(target_dates)
    levels["EQ_TW"] = hkd_series(".TWII", "TWD").reindex(target_dates)
    levels["EQ_KR"] = hkd_series(".KS11", "KRW").reindex(target_dates)
    levels["EQ_JP"] = hkd_series(".N225", "JPY").reindex(target_dates)
    levels["EQ_AU"] = hkd_series(".AXJO", "AUD").reindex(target_dates)
    levels["EQ_IN"] = hkd_series(".NSEI", "INR").reindex(target_dates)
    levels["EQ_CA"] = hkd_series(".GSPTSE", "CAD").reindex(target_dates)

    # Europe equities in HKD
    levels["EQ_EU_STOXX"] = hkd_series(".STOXX", "EUR").reindex(target_dates)
    levels["EQ_EU_FR"] = hkd_series(".FCHI", "EUR").reindex(target_dates)
    levels["EQ_EU_DE"] = hkd_series(".GDAXI", "EUR").reindex(target_dates)
    levels["EQ_EU_UK"] = hkd_series(".FTSE", "GBP").reindex(target_dates)
    levels["EQ_EU_CH"] = hkd_series(".SSMI", "CHF").reindex(target_dates)

    # Global ETFs & Gold in HKD
    levels["EQ_GLB_VT"] = hkd_series("VT", "USD").reindex(target_dates)
    levels["EQ_GLB_ACWI"] = hkd_series("ACWI", "USD").reindex(target_dates)
    levels["EQ_GLB_URTH"] = hkd_series("URTH", "USD").reindex(target_dates)
    levels["EQ_GLB_VYMI"] = hkd_series("VYMI", "USD").reindex(target_dates)
    levels["EQ_US_VYM"] = hkd_series("VYM", "USD").reindex(target_dates)
    levels["GOLD"] = hkd_series("GLD", "USD").reindex(target_dates)

    # Bonds (HKD-converted)
    levels["BD_US_BND"] = hkd_series("BND", "USD").reindex(target_dates)
    levels["BD_US_IEF"] = hkd_series("IEF", "USD").reindex(target_dates)
    levels["BD_US_LQD"] = hkd_series("LQD", "USD").reindex(target_dates)
    levels["BD_INTL_HDG"] = hkd_series("BNDX", "USD").reindex(target_dates)
    levels["BD_INTL_UNHDG_BWX"] = hkd_series("BWX", "USD").reindex(target_dates)
    levels["BD_INTL_UNHDG_IGOV"] = hkd_series("IGOV", "USD").reindex(target_dates)
    levels["BD_ASIA_2821"] = hkd_series("2821-HK", "USD").reindex(target_dates)
    levels["BD_ASIA_EMB"] = hkd_series("EMB", "USD").reindex(target_dates)
    levels["BD_HK_2819"] = hkd_series("2819-HK", "HKD").reindex(target_dates)

    rets = levels.pct_change()

    # Composite / derived factors
    rets["EQ_ASIA_EXJP"] = (
        0.15 * rets["EQ_AU"]
        + 0.19 * (0.7 * rets["EQ_CN_HSCE"] + 0.3 * rets["EQ_CN_CSI300"])
        + 0.05 * rets["EQ_HK_HSI"]
        + 0.11 * rets["EQ_IN"]
        + 0.26 * rets["EQ_KR"]
        + 0.24 * rets["EQ_TW"]
    )
    rets["EQ_EUROPE_MIX"] = (
        0.15 * rets["EQ_EU_FR"]
        + 0.18 * rets["EQ_EU_DE"]
        + 0.24 * rets["EQ_EU_UK"]
        + 0.11 * rets["EQ_EU_CH"]
        + 0.32 * rets["EQ_EU_STOXX"]
    )
    rets["BD_WGBI_HDG"] = 0.45 * rets["BD_US_BND"] + 0.55 * rets["BD_INTL_HDG"]
    rets["BD_WGBI_35HDG"] = (
        0.52 * rets["BD_US_BND"]
        + 0.17 * rets["BD_INTL_HDG"]
        + 0.31 * rets["BD_INTL_UNHDG_IGOV"]
    )
    # Day-count-aware HKD money market accrual (~2.95% gross p.a. over calendar days)
    day_frac = target_dates.to_series().diff().dt.days.fillna(1).clip(lower=1) / 365.0
    rets["CASH_HKD"] = 0.0295 * day_frac.values

    return rets


def baseline_weights() -> dict[str, dict[str, float]]:
    """Published Sep 2026 Fund Performance Review asset allocations mapped to market proxies."""
    return {
        "NF": {
            "EQ_JP": 0.0367,
            "EQ_US_SPX": 0.3771,
            "EQ_EUROPE_MIX": 0.1050,
            "EQ_ASIA_EXJP": 0.0550,
            "EQ_CA": 0.0297,
            "BD_WGBI_HDG": 0.3600,
            "CASH_HKD": 0.0365,
        },
        "NA": {
            "EQ_US_SPX": 0.1285,
            "EQ_EUROPE_MIX": 0.0420,
            "EQ_JP": 0.0150,
            "EQ_ASIA_EXJP": 0.0197,
            "BD_WGBI_HDG": 0.7527,
            "CASH_HKD": 0.0421,
        },
        "3G": {
            "EQ_US_SPX": 0.9925,
            "EQ_CA": 0.0018,
            "CASH_HKD": 0.0057,
        },
        "3E": {
            "EQ_CN_HSCE": 0.0830,
            "EQ_EU_FR": 0.0532,
            "EQ_EU_DE": 0.0542,
            "EQ_IN": 0.0438,
            "EQ_JP": 0.1844,
            "EQ_KR": 0.0882,
            "EQ_EU_CH": 0.0376,
            "EQ_TW": 0.1187,
            "EQ_EU_STOXX": 0.1000,
            "EQ_EU_UK": 0.0744,
            "EQ_US_SPX": 0.0427,
            "EQ_AU": 0.0750,
            "EQ_HK_HSI": 0.0357,
            "CASH_HKD": 0.0091,
        },
        "3F": {
            "EQ_HK_HSI": 0.9963,
            "CASH_HKD": 0.0037,
        },
        "83": {
            "EQ_JP": 0.0602,
            "EQ_KR": 0.0307,
            "EQ_TW": 0.0413,
            "EQ_US_SPX": 0.6637,
            "EQ_EUROPE_MIX": 0.1350,
            "EQ_CN_HSCE": 0.0300,
            "EQ_CA": 0.0300,
            "CASH_HKD": 0.0091,
        },
        "3D": {
            "BD_ASIA_2821": 0.3500,
            "BD_US_IEF": 0.3500,
            "BD_US_LQD": 0.2904,
            "CASH_HKD": 0.0096,
        },
        "63": {
            "BD_WGBI_35HDG": 0.9791,
            "CASH_HKD": 0.0209,
        },
        "R3": {
            "CASH_HKD": 1.0000,
        },
        # 3H published Sep 2026: ~66.29% HK/China Eq + 28.60% HKD Bonds + 5.11% Cash (plus dynamic gold up to 9%)
        "3H": {
            "EQ_HK_HSI": 0.4129,
            "EQ_CN_CSI300": 0.2500,
            "BD_HK_2819": 0.2860,
            "GOLD": 0.0000,
            "CASH_HKD": 0.0511,
        },
        # 93 published Sep 2026: EU 9.98, HK 4.50, JP 6.78, US 14.16, Other Eq 13.90; Bonds 45.69 (35% hdg); Cash 4.99
        "93": {
            "EQ_EU_STOXX": 0.0998,
            "EQ_HK_HSI": 0.0450,
            "EQ_JP": 0.0678,
            "EQ_US_SPX": 0.1416,
            "EQ_ASIA_EXJP": 0.1390,
            "BD_WGBI_35HDG": 0.4569,
            "CASH_HKD": 0.0499,
        },
        "L3": {
            "EQ_AU": 0.1375,
            "EQ_CN_HSCE": 0.1382,
            "EQ_CN_CSI300": 0.0400,
            "EQ_HK_HSI": 0.0930,
            "EQ_IN": 0.0973,
            "EQ_KR": 0.2521,
            "EQ_TW": 0.2252,
            "CASH_HKD": 0.0167,
        },
        "E3": {
            "EQ_EU_FR": 0.1180,
            "EQ_EU_DE": 0.1467,
            "EQ_EU_STOXX": 0.3743,
            "EQ_EU_CH": 0.0971,
            "EQ_EU_UK": 0.2109,
            "EQ_US_SPX": 0.0380,
            "CASH_HKD": 0.0150,
        },
        "D3": {
            "EQ_CN_HSCE": 0.2738,
            "EQ_CN_CSI300": 0.2000,
            "EQ_HK_HSI": 0.1468,
            "EQ_TW": 0.3765,
            "CASH_HKD": 0.0029,
        },
        # N3 published sector breakdown includes 20.88% Health Care (XLV) & 32.96% Tech/IT
        "N3": {
            "EQ_US_SPX": 0.6273,
            "EQ_US_IXIC": 0.1400,
            "EQ_US_XLV": 0.2088,
            "CASH_HKD": 0.0239,
        },
        "53": {
            "EQ_CA": 0.0319,
            "EQ_JP": 0.0625,
            "EQ_US_SPX": 0.7210,
            "EQ_EUROPE_MIX": 0.1655,
            "CASH_HKD": 0.0191,
        },
        "W3": {
            "EQ_EU_STOXX": 0.1755,
            "EQ_HK_HSI": 0.2121,
            "EQ_JP": 0.1240,
            "EQ_US_SPX": 0.1958,
            "EQ_ASIA_EXJP": 0.2217,
            "BD_WGBI_35HDG": 0.0458,
            "CASH_HKD": 0.0251,
        },
        "B3": {
            "EQ_EU_STOXX": 0.0963,
            "EQ_HK_HSI": 0.1137,
            "EQ_JP": 0.0670,
            "EQ_US_SPX": 0.1138,
            "EQ_ASIA_EXJP": 0.1385,
            "BD_WGBI_35HDG": 0.4425,
            "CASH_HKD": 0.0282,
        },
        "V3": {
            "EQ_EU_STOXX": 0.0620,
            "EQ_HK_HSI": 0.0648,
            "EQ_JP": 0.0404,
            "EQ_US_SPX": 0.0671,
            "EQ_ASIA_EXJP": 0.0755,
            "BD_WGBI_35HDG": 0.6559,
            "CASH_HKD": 0.0343,
        },
        # 3J: local European + Asia ex-JP dividend equities + US high div + Japan + 100% HKD hedged bonds
        "3J": {
            "EQ_JP": 0.0762,
            "EQ_US_VYM": 0.1915,
            "EQ_EUROPE_MIX": 0.2142,
            "EQ_ASIA_EXJP": 0.0700,
            "BD_WGBI_HDG": 0.3975,
            "CASH_HKD": 0.0506,
        },
    }


def ridge_calibrate_weights(
    X: np.ndarray,
    y: np.ndarray,
    w_prior: np.ndarray,
    lam: float = 0.002,
    max_total_risk_weight: float = 1.15,
) -> np.ndarray:
    """Closed-form Ridge update shrunk toward published weights, clipped non-negative."""
    n_feat = X.shape[1]
    lhs = X.T @ X + lam * np.eye(n_feat)
    rhs = X.T @ y + lam * w_prior
    w_new = np.linalg.solve(lhs, rhs)
    w_new = np.clip(w_new, 0.0, None)
    s = float(w_new.sum())
    if s > max_total_risk_weight and s > 0:
        w_new = w_new * (max_total_risk_weight / s)
    return w_new


def evaluate_fund(
    fid: str,
    finfo: dict,
    rets: pd.DataFrame,
    w_pub: dict[str, float],
    start_eval: str = "2026-11-02",
    anchor_date: str = "2026-10-30",
    threshold_pct: float = 1.00,
    lookback_days: int = 10,
    trigger_mae_pct: float = 0.25,
) -> dict:
    """Evaluate baseline vs adaptive-calibrated tracking for one fund."""
    p_series = pd.Series({pd.Timestamp(k): float(v) for k, v in finfo["prices"].items()}).sort_index()
    p_sub = p_series.loc[pd.Timestamp(anchor_date):]
    dates = p_sub.index
    rets_sub = rets.reindex(dates)

    day_frac = dates.to_series().diff().dt.days.fillna(1).clip(lower=1) / 365.0
    daily_fer = (PUBLISHED_FER[fid] / 100.0) * day_frac.values
    act_ret = p_sub.pct_change()

    # 1. Baseline return strictly from published allocation
    base_ret = pd.Series(0.0, index=dates)
    for fac, wt in w_pub.items():
        base_ret = base_ret + wt * rets_sub[fac]
    base_ret = base_ret - daily_fer

    # 2. Walk-forward adaptive calibration (Requirement 5):
    # Separate risky factors (non-cash) from CASH_HKD
    risk_factors = [f for f in w_pub.keys() if f != "CASH_HKD"]
    w_prior = np.array([w_pub[f] for f in risk_factors], dtype=float)

    cal_ret = base_ret.copy()
    cal_weights_history: list[dict] = []
    adjusted_on_dates: list[str] = []
    current_w = w_prior.copy()

    # Check both baseline and walk-forward
    for i in range(1, len(dates)):
        d = dates[i]
        # Only consider adjustment if we have enough past data (at least 7 days)
        # and either a recent breach (> threshold_pct) OR rolling MAE > trigger_mae_pct
        if i >= 7 and risk_factors:
            hist_slice = slice(max(1, i - lookback_days), i)
            past_err = ((act_ret.iloc[hist_slice] - cal_ret.iloc[hist_slice]) * 100.0).dropna()
            breached_recently = bool((past_err.abs() > threshold_pct).any())
            high_rolling_err = bool(len(past_err) >= 5 and past_err.abs().mean() > trigger_mae_pct)

            if breached_recently or high_rolling_err:
                win_start = max(1, i - 15)
                X_win = rets_sub[risk_factors].iloc[win_start:i].values
                y_win = (act_ret.iloc[win_start:i].values + daily_fer[win_start:i])
                lam_eff = 0.0015 if len(risk_factors) <= 6 else 0.0060
                w_cand = ridge_calibrate_weights(X_win, y_win, w_prior, lam=lam_eff)
                current_w = w_cand
                adjusted_on_dates.append(d.strftime("%Y-%m-%d"))

        if risk_factors:
            cash_wt = max(0.0, 1.0 - float(current_w.sum()))
            r_day = float(np.dot(current_w, rets_sub[risk_factors].iloc[i].values)) + cash_wt * float(rets_sub["CASH_HKD"].iloc[i]) - float(daily_fer[i])
        else:
            r_day = float(base_ret.iloc[i])
        cal_ret.iloc[i] = r_day
        cal_weights_history.append({
            "date": d.strftime("%Y-%m-%d"),
            **{f: round(float(current_w[j]), 4) for j, f in enumerate(risk_factors)},
            "CASH_HKD": round(max(0.0, 1.0 - float(current_w.sum())), 4),
        })

    # Reconstruct price paths anchored at anchor_date
    base_price = pd.Series(index=dates, dtype=float)
    cal_price = pd.Series(index=dates, dtype=float)
    base_price.iloc[0] = p_sub.iloc[0]
    cal_price.iloc[0] = p_sub.iloc[0]
    for i in range(1, len(dates)):
        base_price.iloc[i] = base_price.iloc[i - 1] * (1.0 + base_ret.iloc[i])
        cal_price.iloc[i] = cal_price.iloc[i - 1] * (1.0 + cal_ret.iloc[i])

    eval_df = pd.DataFrame({
        "actual_price": p_sub,
        "base_est_price": base_price,
        "cal_est_price": cal_price,
        "actual_pct": act_ret * 100.0,
        "base_est_pct": base_ret * 100.0,
        "cal_est_pct": cal_ret * 100.0,
        "base_diff_pct": (act_ret - base_ret) * 100.0,
        "cal_diff_pct": (act_ret - cal_ret) * 100.0,
    }).loc[pd.Timestamp(start_eval):]

    # Latest full-window calibrated weights (for next-day forward estimation)
    if risk_factors:
        X_all = rets_sub[risk_factors].iloc[1:].values
        y_all = (act_ret.iloc[1:].values + daily_fer[1:])
        lam_eff = 0.0015 if len(risk_factors) <= 6 else 0.0060
        w_latest = ridge_calibrate_weights(X_all, y_all, w_prior, lam=lam_eff)
        latest_weights = {
            **{f: round(float(w_latest[j]), 4) for j, f in enumerate(risk_factors)},
            "CASH_HKD": round(max(0.0, 1.0 - float(w_latest.sum())), 4),
        }
    else:
        latest_weights = dict(w_pub)

    base_breaches = eval_df[eval_df["base_diff_pct"].abs() > threshold_pct]
    cal_breaches = eval_df[eval_df["cal_diff_pct"].abs() > threshold_pct]

    return {
        "fid": fid,
        "name": finfo["name"],
        "name_chi": finfo["name_chi"],
        "category": finfo.get("category"),
        "category_chi": finfo.get("category_chi"),
        "fer_pct": PUBLISHED_FER[fid],
        "anchor_date": anchor_date,
        "anchor_price": float(p_sub.iloc[0]),
        "latest_date": dates[-1].strftime("%Y-%m-%d"),
        "latest_actual_price": float(p_sub.iloc[-1]),
        "latest_base_est_price": float(base_price.iloc[-1]),
        "latest_cal_est_price": float(cal_price.iloc[-1]),
        "cum_actual_pct": float((p_sub.iloc[-1] / p_sub.iloc[0] - 1.0) * 100.0),
        "cum_base_est_pct": float((base_price.iloc[-1] / base_price.iloc[0] - 1.0) * 100.0),
        "cum_cal_est_pct": float((cal_price.iloc[-1] / cal_price.iloc[0] - 1.0) * 100.0),
        "base_mae_pct": float(eval_df["base_diff_pct"].abs().mean()),
        "base_max_abs_diff_pct": float(eval_df["base_diff_pct"].abs().max()),
        "base_breach_count": int(len(base_breaches)),
        "cal_mae_pct": float(eval_df["cal_diff_pct"].abs().mean()),
        "cal_max_abs_diff_pct": float(eval_df["cal_diff_pct"].abs().max()),
        "cal_breach_count": int(len(cal_breaches)),
        "was_adjusted": len(adjusted_on_dates) > 0,
        "adjusted_dates_count": len(adjusted_on_dates),
        "first_adjusted_date": adjusted_on_dates[0] if adjusted_on_dates else None,
        "published_weights": w_pub,
        "latest_calibrated_weights": latest_weights,
        "table": eval_df,
    }


def run_all(threshold_pct: float = 1.00) -> dict[str, dict]:
    aia = json.loads((DATA_DIR / "aia_mpf_actual_prices.json").read_text())
    mkt = json.loads((DATA_DIR / "market_proxies.json").read_text())

    # Union of all fund valuation dates from 2026-10-30 onward
    all_dates = pd.DatetimeIndex(
        sorted({
            pd.Timestamp(d)
            for fid in FUND_ORDER
            for d in aia["funds"][fid]["prices"].keys()
            if d >= "2026-10-30"
        })
    )
    rets = build_factor_returns(mkt, all_dates)
    weights_map = baseline_weights()

    results = {}
    for fid in FUND_ORDER:
        results[fid] = evaluate_fund(
            fid, aia["funds"][fid], rets, weights_map[fid], threshold_pct=threshold_pct
        )
    return results


if __name__ == "__main__":
    res = run_all(threshold_pct=1.00)
    print(f"{'ID':3s} {'Fund':16s} {'BaseMAE':>7s} {'BaseMax':>7s} {'CalMAE':>7s} {'CalMax':>7s} {'Adj?':>5s} {'CumAct%':>8s} {'BaseEst%':>8s} {'CalEst%':>8s}")
    for fid in FUND_ORDER:
        r = res[fid]
        nm = r["name_chi"].split(" - ")[-1][:14]
        print(
            f"{fid:3s} {nm:16s} "
            f"{r['base_mae_pct']:7.3f} {r['base_max_abs_diff_pct']:7.3f} "
            f"{r['cal_mae_pct']:7.3f} {r['cal_max_abs_diff_pct']:7.3f} "
            f"{('YES' if r['was_adjusted'] else 'no'):>5s} "
            f"{r['cum_actual_pct']:8.2f} {r['cum_base_est_pct']:8.2f} {r['cum_cal_est_pct']:8.2f}"
        )
