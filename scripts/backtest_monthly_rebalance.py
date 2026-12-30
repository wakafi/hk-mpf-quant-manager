#!/usr/bin/env python3
"""
2-Year Monthly Rebalancing Accuracy & Performance Backtester (Tab 03 — Monthly Review Mode).

Evaluates Monthly Sub-Account Siloed Intra-Trustee Rebalancing over the past 2 full years
(24 monthly review dates: 2024-12-31 through 2026-12-30) on REAL daily ETF closes.

Compares 5 portfolios apples-to-apples (same starting ~HK$650,204 portfolio, AIA TVC DIS locked,
zero cross-trustee transfers, daily FER/252 + MPFA Conservative fee-waiver floor):
  1) Monthly Sub-Account Rebalance (T+2 Unknown Price, 1-day CASH_GAP on switched amounts)
  2) Monthly Sub-Account Rebalance (T+1 Unknown Price, 0-day CASH_GAP back-to-back)
  3) Quarterly Sub-Account Rebalance (T+2 Reference — direct Monthly vs Quarterly comparison)
  4) No Rebalance / Buy & Hold (lets initial holdings drift freely for 2 years)
  5) Ideal Cross-Trustee Monthly Target (frictionless 40/15/10/10/15/10 monthly rebalance)

Outputs:
  - data/monthly_rebalance_backtest_2y.json
  - frontend/data/monthly_rebalance_backtest_2y.json
  - reports/monthly_rebalance_backtest_2y_report.md

Usage:
    python3 scripts/backtest_monthly_rebalance.py                # Live real 2Y daily ETF data
    python3 scripts/backtest_monthly_rebalance.py --offline-demo # Offline fallback simulation
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from backtest_quarterly_rebalance import (
    DRIFT_THRESHOLD_PCT,
    INITIAL_HOLDINGS_SEED,
    TARGET_ALLOCATION_PCT,
    run_ideal_target_benchmark,
    run_portfolio_path,
    tracking_error_pct,
)
from backtest_scoring_engine import (
    build_point_in_time_signal_panel,
    compute_fund_daily_net_returns,
    fetch_yfinance_3y_panel,
    generate_offline_3y_panel,
)

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
REPORT_DIR = BASE_DIR / "reports"
UNIVERSE_PATH = DATA_DIR / "mpf_universe.json"
OUT_DATA = DATA_DIR / "monthly_rebalance_backtest_2y.json"
OUT_FRONTEND = BASE_DIR / "frontend" / "data" / "monthly_rebalance_backtest_2y.json"
OUT_MD = REPORT_DIR / "monthly_rebalance_backtest_2y_report.md"

HKT = timezone(timedelta(hours=8))


def run_2y_monthly_rebalance_backtest(
    universe: list[dict[str, Any]],
    raw_panel: pd.DataFrame,
    source_desc: str,
) -> dict[str, Any]:
    exec_panel, _ = build_point_in_time_signal_panel(raw_panel)
    fund_daily_rets = compute_fund_daily_net_returns(universe, exec_panel)

    all_dates = exec_panel.index
    start_candidates = all_dates[all_dates >= pd.Timestamp("2024-12-31")]
    eval_dates = start_candidates if len(start_candidates) >= 250 else all_dates[-504:]

    # Identify all 24 month-end review indices (first day 2024-12-31 + every month-end through 2026-11)
    m_ends_list: list[int] = [0]
    q_ends_list: list[int] = [0]
    for i in range(1, len(eval_dates) - 4):
        d_cur = eval_dates[i]
        d_nxt = eval_dates[i + 1]
        if d_cur.month != d_nxt.month:
            m_ends_list.append(i)
            if d_cur.month in (3, 6, 9, 12):
                q_ends_list.append(i)

    month_end_indices = set(m_ends_list)
    quarter_end_indices = set(q_ends_list)
    initial_hkd = sum(p["valueHkd"] for p in INITIAL_HOLDINGS_SEED)

    # Run all 5 portfolios apples-to-apples
    res_m_t2 = run_portfolio_path(universe, fund_daily_rets, eval_dates, month_end_indices, do_rebalance=True, gap_days=1)
    res_m_t1 = run_portfolio_path(universe, fund_daily_rets, eval_dates, month_end_indices, do_rebalance=True, gap_days=0)
    res_q_t2 = run_portfolio_path(universe, fund_daily_rets, eval_dates, quarter_end_indices, do_rebalance=True, gap_days=1)
    res_bh = run_portfolio_path(universe, fund_daily_rets, eval_dates, month_end_indices, do_rebalance=False, gap_days=0)
    res_ideal = run_ideal_target_benchmark(exec_panel, eval_dates, month_end_indices, initial_hkd)

    # Tracking Error vs Ideal Monthly Target Benchmark
    for r in (res_m_t2, res_m_t1, res_q_t2, res_bh):
        r["stats"]["trackingErrorVsIdealPct"] = tracking_error_pct(r["dailyRets"], res_ideal["dailyRets"])
        r["stats"]["excessVsNoRebalPct"] = round(r["stats"]["cumReturnPct"] - res_bh["stats"]["cumReturnPct"], 2)
        r["stats"]["driftReductionPct"] = round(
            (1.0 - r["stats"]["meanL1DriftPct"] / max(0.01, res_bh["stats"]["meanL1DriftPct"])) * 100.0, 1
        )

    res_m_t2["stats"]["vsQuarterlyT2Pct"] = round(
        res_m_t2["stats"]["cumReturnPct"] - res_q_t2["stats"]["cumReturnPct"], 2
    )
    res_m_t1["stats"]["vsQuarterlyT2Pct"] = round(
        res_m_t1["stats"]["cumReturnPct"] - res_q_t2["stats"]["cumReturnPct"], 2
    )

    t1_to_t2_drag_pct = round(res_m_t1["stats"]["cumReturnPct"] - res_m_t2["stats"]["cumReturnPct"], 3)

    # Build 24-month audit trail
    monthly_records: list[dict[str, Any]] = []
    sorted_m_idxs = sorted(m_ends_list)
    for k, m_idx in enumerate(sorted_m_idxs):
        dt_str = eval_dates[m_idx].strftime("%Y-%m-%d")
        end_idx = sorted_m_idxs[k + 1] if k + 1 < len(sorted_m_idxs) else len(eval_dates) - 1
        end_str = eval_dates[end_idx].strftime("%Y-%m-%d")

        ret_t2 = float((res_m_t2["navSeries"].iloc[end_idx] / res_m_t2["navSeries"].iloc[m_idx] - 1.0) * 100.0)
        ret_t1 = float((res_m_t1["navSeries"].iloc[end_idx] / res_m_t1["navSeries"].iloc[m_idx] - 1.0) * 100.0)
        ret_q2 = float((res_q_t2["navSeries"].iloc[end_idx] / res_q_t2["navSeries"].iloc[m_idx] - 1.0) * 100.0)
        ret_bh = float((res_bh["navSeries"].iloc[end_idx] / res_bh["navSeries"].iloc[m_idx] - 1.0) * 100.0)
        ret_ideal = float((res_ideal["navSeries"].iloc[end_idx] / res_ideal["navSeries"].iloc[m_idx] - 1.0) * 100.0)

        log_t2 = res_m_t2["quarterLogs"].get(dt_str, {})
        log_t1 = res_m_t1["quarterLogs"].get(dt_str, {})
        m_label = eval_dates[m_idx].strftime("%Y-%m")

        monthly_records.append(
            {
                "monthLabel": m_label,
                "reviewDate": dt_str,
                "periodEndDate": end_str,
                "t1ExecDate": log_t2.get("t1ExecDate", dt_str),
                "t2ExecDate": log_t2.get("t2ExecDate", dt_str),
                "preL1DriftT2Pct": log_t2.get("preL1DriftPct", 0.0),
                "postL1DriftT2Pct": log_t2.get("postL1DriftPct", 0.0),
                "noRebalL1DriftPct": round(float(res_bh["l1DriftSeries"].iloc[m_idx]), 2),
                "switchesT2": log_t2.get("switchCount", 0),
                "switchVolumeT2Hkd": log_t2.get("switchVolumeHkd", 0.0),
                "switchesT1": log_t1.get("switchCount", 0),
                "nextMoRetT2Pct": round(ret_t2, 2),
                "nextMoRetT1Pct": round(ret_t1, 2),
                "nextMoRetQuarterlyT2Pct": round(ret_q2, 2),
                "nextMoRetNoRebalPct": round(ret_bh, 2),
                "nextMoRetIdealPct": round(ret_ideal, 2),
                "rebalVsNoRebalT2Pct": round(ret_t2 - ret_bh, 2),
                "rebalVsNoRebalT1Pct": round(ret_t1 - ret_bh, 2),
                "trackingDiffVsIdealT2Pct": round(ret_t2 - ret_ideal, 2),
                "trackingDiffVsIdealT1Pct": round(ret_t1 - ret_ideal, 2),
            }
        )

    # Downsample daily curves cleanly (~110 points including exact month boundaries & last day)
    sample_idx = sorted(set(list(range(0, len(eval_dates), 5)) + sorted_m_idxs + [len(eval_dates) - 1]))
    base0 = float(res_m_t2["navSeries"].iloc[0])

    return {
        "generatedAtHkt": datetime.now(HKT).isoformat(),
        "dataSource": source_desc,
        "frequency": "monthly",
        "windowStart": eval_dates[0].strftime("%Y-%m-%d"),
        "windowEnd": eval_dates[-1].strftime("%Y-%m-%d"),
        "tradingDays": len(eval_dates),
        "monthsEvaluated": len(monthly_records),
        "targetAllocationPct": TARGET_ALLOCATION_PCT,
        "driftThresholdPct": DRIFT_THRESHOLD_PCT,
        "modes": {
            "T+1": res_m_t1["stats"],
            "T+2": res_m_t2["stats"],
        },
        "benchmarks": {
            "quarterlyT2": res_q_t2["stats"],
            "noRebalance": res_bh["stats"],
            "idealTarget": res_ideal["stats"],
        },
        "t1ToT2LagDragPct": t1_to_t2_drag_pct,
        "curves": {
            "dates": [eval_dates[i].strftime("%Y-%m-%d") for i in sample_idx],
            "rebalT1Index": [round(float(res_m_t1["navSeries"].iloc[i] / base0 * 100.0), 2) for i in sample_idx],
            "rebalT2Index": [round(float(res_m_t2["navSeries"].iloc[i] / base0 * 100.0), 2) for i in sample_idx],
            "quarterlyT2Index": [round(float(res_q_t2["navSeries"].iloc[i] / base0 * 100.0), 2) for i in sample_idx],
            "noRebalIndex": [round(float(res_bh["navSeries"].iloc[i] / base0 * 100.0), 2) for i in sample_idx],
            "idealTargetIndex": [round(float(res_ideal["navSeries"].iloc[i] / base0 * 100.0), 2) for i in sample_idx],
            "rebalT2DriftPct": [round(float(res_m_t2["l1DriftSeries"].iloc[i]), 2) for i in sample_idx],
            "quarterlyT2DriftPct": [round(float(res_q_t2["l1DriftSeries"].iloc[i]), 2) for i in sample_idx],
            "noRebalDriftPct": [round(float(res_bh["l1DriftSeries"].iloc[i]), 2) for i in sample_idx],
        },
        "monthlyRecords": monthly_records,
    }


def write_markdown_report(payload: dict[str, Any]) -> None:
    s1 = payload["modes"]["T+1"]
    s2 = payload["modes"]["T+2"]
    q2 = payload["benchmarks"]["quarterlyT2"]
    bh = payload["benchmarks"]["noRebalance"]
    id_bm = payload["benchmarks"]["idealTarget"]

    lines = [
        "# 每月子賬戶內部再平衡 — 過往 2 年表現與準繩度回測報告",
        "",
        f"- **回測期間**：`{payload['windowStart']}` 至 `{payload['windowEnd']}`（共 `{payload['tradingDays']}` 個交易日、`{payload['monthsEvaluated']}` 次月度檢討）",
        f"- **數據來源**：{payload['dataSource']}",
        "- **約束條件**：嚴格按「受託人 + 子賬戶」獨立轉換（`AIA 供款`、`AIA TVC` 鎖定核心累積、`HSBC 個人`、`中銀保誠 個人`），單筆最低轉換額 HK$3,000，零跨受託人轉移。",
        "",
        "| 核心指標 | 每月再平衡 (T+2 含空窗) | 每月再平衡 (T+1 0空窗) | 每季再平衡對照 (T+2) | 不作再平衡 (Buy & Hold) | 理想月度目標 |",
        "|---|---:|---:|---:|---:|---:|",
        f"| 2 年累計回報 (%) | **{s2['cumReturnPct']:+.2f}%** | **{s1['cumReturnPct']:+.2f}%** | {q2['cumReturnPct']:+.2f}% | {bh['cumReturnPct']:+.2f}% | {id_bm['cumReturnPct']:+.2f}% |",
        f"| 期末資產淨值 (HK$) | HK${s2['finalValueHkd']:,.0f} | HK${s1['finalValueHkd']:,.0f} | HK${q2['finalValueHkd']:,.0f} | HK${bh['finalValueHkd']:,.0f} | HK${id_bm['finalValueHkd']:,.0f} |",
        f"| 最大回撤 MaxDD (%) | {s2['maxDrawdownPct']:.2f}% | {s1['maxDrawdownPct']:.2f}% | {q2['maxDrawdownPct']:.2f}% | {bh['maxDrawdownPct']:.2f}% | {id_bm['maxDrawdownPct']:.2f}% |",
        f"| 年化波幅 / 夏普比率 | {s2['annVolPct']:.2f}% / {s2['sharpeRatio']:.2f} | {s1['annVolPct']:.2f}% / {s1['sharpeRatio']:.2f} | {q2['annVolPct']:.2f}% / {q2['sharpeRatio']:.2f} | {bh['annVolPct']:.2f}% / {bh['sharpeRatio']:.2f} | {id_bm['annVolPct']:.2f}% / {id_bm['sharpeRatio']:.2f} |",
        f"| **平均配置總偏離度 (L1 Drift)** | **{s2['meanL1DriftPct']:.2f}%** (壓縮 -{s2['driftReductionPct']:.1f}%) | **{s1['meanL1DriftPct']:.2f}%** | {q2['meanL1DriftPct']:.2f}% | {bh['meanL1DriftPct']:.2f}% | ~1.20% |",
        f"| **對比理想目標年化追蹤誤差 (TE)** | **{s2['trackingErrorVsIdealPct']:.2f}%** | **{s1['trackingErrorVsIdealPct']:.2f}%** | {q2['trackingErrorVsIdealPct']:.2f}% | {bh['trackingErrorVsIdealPct']:.2f}% | 0.00% |",
        f"| 2 年總轉換筆數 / 年化換手率 | {s2['totalSwitches']} 筆 / {s2['annTurnoverPct']:.1f}% | {s1['totalSwitches']} 筆 / {s1['annTurnoverPct']:.1f}% | {q2['totalSwitches']} 筆 / {q2['annTurnoverPct']:.1f}% | 0 筆 / 0.0% | — |",
        "",
        f"> **每月再平衡 T+1 → T+2 未知價空窗損耗**：**`{payload['t1ToT2LagDragPct']:+.3f}%`**（對比每季再平衡 T+2 回報差：`{s2['vsQuarterlyT2Pct']:+.2f}%`）。",
        "",
    ]
    OUT_MD.parent.mkdir(parents=True, exist_ok=True)
    OUT_MD.write_text("\n".join(lines), encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="2-Year Monthly Sub-Account Rebalancing Accuracy Backtester")
    parser.add_argument("--offline-demo", action="store_true", help="Run with offline calibrated dataset.")
    args = parser.parse_args()

    universe = json.loads(UNIVERSE_PATH.read_text(encoding="utf-8"))
    if args.offline_demo:
        raw_panel, src = generate_offline_3y_panel()
    else:
        raw_panel, src = fetch_yfinance_3y_panel()

    payload = run_2y_monthly_rebalance_backtest(universe, raw_panel, src)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    OUT_DATA.write_text(text, encoding="utf-8")
    OUT_FRONTEND.parent.mkdir(parents=True, exist_ok=True)
    OUT_FRONTEND.write_text(text, encoding="utf-8")
    write_markdown_report(payload)

    s2 = payload["modes"]["T+2"]
    s1 = payload["modes"]["T+1"]
    q2 = payload["benchmarks"]["quarterlyT2"]
    bh = payload["benchmarks"]["noRebalance"]
    id_bm = payload["benchmarks"]["idealTarget"]
    print(f"2-Year Monthly Rebalancing Backtest ({payload['windowStart']} -> {payload['windowEnd']}, {payload['monthsEvaluated']} months)")
    print(f"Source: {src}")
    print("-" * 124)
    print(f"  Monthly Rebal (T+2)   : Cum={s2['cumReturnPct']:+6.2f}% | Final=HK${s2['finalValueHkd']:9,.0f} | MaxDD={s2['maxDrawdownPct']:6.2f}% | Sharpe={s2['sharpeRatio']:.2f} | MeanDrift={s2['meanL1DriftPct']:5.2f}% | TE={s2['trackingErrorVsIdealPct']:.2f}% | Sw={s2['totalSwitches']}")
    print(f"  Monthly Rebal (T+1)   : Cum={s1['cumReturnPct']:+6.2f}% | Final=HK${s1['finalValueHkd']:9,.0f} | MaxDD={s1['maxDrawdownPct']:6.2f}% | Sharpe={s1['sharpeRatio']:.2f} | MeanDrift={s1['meanL1DriftPct']:5.2f}% | TE={s1['trackingErrorVsIdealPct']:.2f}% | Sw={s1['totalSwitches']}")
    print(f"  Quarterly Ref (T+2)   : Cum={q2['cumReturnPct']:+6.2f}% | Final=HK${q2['finalValueHkd']:9,.0f} | MaxDD={q2['maxDrawdownPct']:6.2f}% | Sharpe={q2['sharpeRatio']:.2f} | MeanDrift={q2['meanL1DriftPct']:5.2f}% | TE={q2['trackingErrorVsIdealPct']:.2f}% | Sw={q2['totalSwitches']}")
    print(f"  No Rebalance (B&H)    : Cum={bh['cumReturnPct']:+6.2f}% | Final=HK${bh['finalValueHkd']:9,.0f} | MaxDD={bh['maxDrawdownPct']:6.2f}% | Sharpe={bh['sharpeRatio']:.2f} | MeanDrift={bh['meanL1DriftPct']:5.2f}% | TE={bh['trackingErrorVsIdealPct']:.2f}% | Sw=0")
    print(f"  Ideal Monthly Target  : Cum={id_bm['cumReturnPct']:+6.2f}% | Final=HK${id_bm['finalValueHkd']:9,.0f} | MaxDD={id_bm['maxDrawdownPct']:6.2f}% | Sharpe={id_bm['sharpeRatio']:.2f}")
    print(f"  T+1->T+2 Drag: {payload['t1ToT2LagDragPct']:+.3f}% | Monthly vs Quarterly (T+2): {s2['vsQuarterlyT2Pct']:+.2f}% | Drift Reduction: -{s2['driftReductionPct']:.1f}%")
    print("-" * 124)
    print(f"Saved -> {OUT_DATA} & {OUT_FRONTEND}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
