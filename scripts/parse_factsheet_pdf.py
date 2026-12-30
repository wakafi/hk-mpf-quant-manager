#!/usr/bin/env python3
"""
Quarterly Hong Kong MPF Fund Fact Sheet PDF Parser -> mpf_universe.json

Extracts:
  - Fund Name (Chinese & English)
  - Fund Expense Ratio (FER %)
  - Latest NAV (if present) & As-Of Reporting Date
  - Underlying Asset / Regional Allocation mapped to the 8 standardized factors:
      US_EQ, HK_CN_EQ, JP_EQ, ASIA_EQ, EU_EQ, BOND, CASH, EM_EQ

Includes:
  - Full production parser verified on AIA MPF Prime Value Choice Fund Performance Review PDFs.
  - Pluggable regional label mapping & template parsers for HSBC, BOCI-Prudential, Manulife, and Sun Life.

Usage:
    python3 scripts/parse_factsheet_pdf.py \
        --pdf data/aia-mpf-prime-value-choice-fund-performance-review-sep-2026.pdf \
        --trustee AIA \
        --output reports/parsed_aia_factsheet.json
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

from pypdf import PdfReader

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_PDF = BASE_DIR / "data" / "aia-mpf-prime-value-choice-fund-performance-review-sep-2026.pdf"
DEFAULT_UNIVERSE = BASE_DIR / "data" / "mpf_universe.json"

STANDARD_FACTORS = ["US_EQ", "HK_CN_EQ", "JP_EQ", "ASIA_EQ", "EU_EQ", "BOND", "CASH", "EM_EQ"]

# Regional / Asset label -> 8-factor mapping rules (case-insensitive substring matching)
LABEL_FACTOR_RULES: list[tuple[str, str | dict[str, float]]] = [
    # Fixed income & cash first so "United States Bonds" maps to BOND, not US_EQ
    ("bond", "BOND"),
    ("債券", "BOND"),
    ("fixed income", "BOND"),
    ("debt", "BOND"),
    ("sovereign", "BOND"),
    ("主權債", "BOND"),
    ("agency", "BOND"),
    ("代理", "BOND"),
    ("corporate", "BOND"),
    ("企業", "BOND"),
    ("cash", "CASH"),
    ("現金", "CASH"),
    ("deposit", "CASH"),
    ("money market", "CASH"),
    ("貨幣市場", "CASH"),
    ("certificates of deposit", "CASH"),
    # Equities by region
    ("united states", "US_EQ"),
    ("north america", "US_EQ"),
    ("u.s.", "US_EQ"),
    ("美國", "US_EQ"),
    ("北美", "US_EQ"),
    ("canada", "US_EQ"),
    ("加拿大", "US_EQ"),
    ("hong kong", "HK_CN_EQ"),
    ("china", "HK_CN_EQ"),
    ("香港", "HK_CN_EQ"),
    ("中國", "HK_CN_EQ"),
    ("中港", "HK_CN_EQ"),
    ("japan", "JP_EQ"),
    ("日本", "JP_EQ"),
    ("taiwan", "ASIA_EQ"),
    ("台灣", "ASIA_EQ"),
    ("korea", "ASIA_EQ"),
    ("韓國", "ASIA_EQ"),
    ("australia", "ASIA_EQ"),
    ("澳洲", "ASIA_EQ"),
    ("india", "ASIA_EQ"),
    ("印度", "ASIA_EQ"),
    ("singapore", "ASIA_EQ"),
    ("asia", "ASIA_EQ"),
    ("亞洲", "ASIA_EQ"),
    ("亞太", "ASIA_EQ"),
    ("europe", "EU_EQ"),
    ("united kingdom", "EU_EQ"),
    ("france", "EU_EQ"),
    ("germany", "EU_EQ"),
    ("switzerland", "EU_EQ"),
    ("netherlands", "EU_EQ"),
    ("荷蘭", "EU_EQ"),
    ("歐洲", "EU_EQ"),
    ("英國", "EU_EQ"),
    ("法國", "EU_EQ"),
    ("德國", "EU_EQ"),
    ("瑞士", "EU_EQ"),
    ("emerging", "EM_EQ"),
    ("新興市場", "EM_EQ"),
    # Catch-all "Other Countries / Other Equities" in Global/Eurasia funds
    ("other countries", {"EU_EQ": 0.55, "ASIA_EQ": 0.30, "HK_CN_EQ": 0.15}),
    ("其他國家", {"EU_EQ": 0.55, "ASIA_EQ": 0.30, "HK_CN_EQ": 0.15}),
    ("other equities", {"EU_EQ": 0.50, "ASIA_EQ": 0.30, "US_EQ": 0.20}),
    ("其他股票", {"EU_EQ": 0.50, "ASIA_EQ": 0.30, "US_EQ": 0.20}),
]


def normalize_allocation(raw_weights: dict[str, float]) -> dict[str, float]:
    """Normalize 8-factor weights so non-negative weights sum cleanly to 1.00."""
    cleaned = {k: max(0.0, float(raw_weights.get(k, 0.0))) for k in STANDARD_FACTORS}
    total = sum(cleaned.values())
    if total <= 0:
        cleaned["CASH"] = 1.0
        return cleaned
    rounded = {k: round(v / total, 4) for k, v in cleaned.items()}
    # Absorb tiny rounding residual into largest bucket
    diff = round(1.0 - sum(rounded.values()), 4)
    if abs(diff) > 0:
        largest_k = max(rounded.keys(), key=lambda k: rounded[k])
        rounded[largest_k] = round(rounded[largest_k] + diff, 4)
    return rounded


def infer_fund_default_factor(fund_name: str, descriptor: str) -> str | None:
    """Infer default non-cash factor for pure bond or single-region sector-breakdown funds."""
    ctx = f"{fund_name} {descriptor}".lower()
    if any(k in ctx for k in ("保守基金", "conservative", "貨幣市場", "money market", "保證組合", "guaranteed")):
        return "CASH"
    if any(k in ctx for k in ("債券基金", "bond fund")):
        return "BOND"
    if any(k in ctx for k in ("北美", "美洲", "美國", "north america", "american", "united states")):
        return "US_EQ"
    if any(k in ctx for k in ("中港", "hong kong and china", "china hk", "香港股票")):
        return "HK_CN_EQ"
    if any(k in ctx for k in ("日本股票", "japan equity")):
        return "JP_EQ"
    if any(k in ctx for k in ("歐洲股票", "european equity")):
        return "EU_EQ"
    return None


def map_label_to_factors(
    label: str,
    pct_val: float,
    accum: dict[str, float],
    default_non_cash_factor: str | None = None,
) -> None:
    low = label.lower()
    weight = pct_val / 100.0

    # Cash always maps to CASH first
    if any(k in low for k in ("cash", "現金", "deposit", "money market", "貨幣市場", "certificates of deposit", "存款")):
        accum["CASH"] += weight
        return

    # Pure Bond or Single-Country Equity (sector breakdown) funds map all non-cash holdings cleanly
    if default_non_cash_factor in ("BOND", "CASH"):
        accum[default_non_cash_factor] += weight
        return

    for keyword, target in LABEL_FACTOR_RULES:
        if keyword in low:
            if isinstance(target, dict):
                for fac, share in target.items():
                    accum[fac] += weight * share
            else:
                accum[target] += weight
            return

    # Sector labels (e.g. Financials, IT, Health Care) on single-region equity funds
    if default_non_cash_factor:
        accum[default_non_cash_factor] += weight
        return

    accum["CASH"] += weight


def orthogonalize_asia_allocation(alloc: dict[str, float], fund_name: str) -> dict[str, float]:
    """
    Prevent China/HK double-counting when ASIA_EQ maps to AAXJ (which already embeds ~30% HK/China).
    For pure Asia ex-Japan / Asia Pacific / Eurasia / World funds, roll HK_CN_EQ into ASIA_EQ.
    """
    low = fund_name.lower()
    out = dict(alloc)
    if any(k in low for k in ("亞洲股票", "亞太", "asian equity", "asia pacific", "亞歐", "eurasia", "全球", "world")):
        if out.get("ASIA_EQ", 0.0) > 0 and out.get("HK_CN_EQ", 0.0) > 0:
            out["ASIA_EQ"] = round(out["ASIA_EQ"] + out["HK_CN_EQ"], 4)
            out["HK_CN_EQ"] = 0.0
    return normalize_allocation(out)


def extract_as_of_date(text: str) -> str:
    m = re.search(r"截至\s*(\d{4})年(\d{1,2})月(\d{1,2})日", text)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return "2026-09-30"


def parse_aia_factsheet_pdf(pdf_path: Path) -> list[dict[str, Any]]:
    """Parse AIA MPF Prime Value Choice quarterly/monthly Fund Performance Review PDF."""
    reader = PdfReader(str(pdf_path))
    parsed_funds: list[dict[str, Any]] = []

    for page_idx, page in enumerate(reader.pages):
        raw_text = page.extract_text() or ""
        # Strip embedded PDF control chars (e.g., \x03) used by AIA PDF glyph spacing
        text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", raw_text)
        if "基金資料 | FUND FACTS" not in text or "資產分布 | ASSET ALLOCATION" not in text:
            continue

        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        as_of = extract_as_of_date(text)

        # Fund Name appears immediately after the "截至YYYY年M月D日 As at ..." banner line
        fund_name_zh = ""
        fund_name_en = ""
        for idx, ln in enumerate(lines):
            if "As at " in ln and idx + 2 < len(lines):
                fund_name_zh = re.sub(r"[\^*#†]+$", "", lines[idx + 1]).strip()
                fund_name_en = re.sub(r"[\^*#†]+$", "", lines[idx + 2]).strip()
                break

        if not fund_name_zh:
            continue

        # Extract NAV and FER from the FUND FACTS section
        nav_match = re.search(r"HK\$\s*([0-9,]+\.\d+)\s*港元", text)
        latest_nav = float(nav_match.group(1).replace(",", "")) if nav_match else None

        # FER appears right after fund size inside FUND FACTS
        fer_pct: float | None = None
        facts_section = text.split("基金資料 | FUND FACTS", 1)[1].split("資產分布 | ASSET ALLOCATION", 1)[0]
        colon_pcts = re.findall(r"[：:]\s*(\d+\.\d+)\s*%", facts_section)
        if colon_pcts:
            fer_pct = round(float(colon_pcts[0]), 2)

        default_factor = infer_fund_default_factor(f"{fund_name_zh} {fund_name_en}", facts_section)

        # Extract Asset Allocation pairs:
        # In AIA PDFs, percentage values appear immediately before "資產分布 | ASSET ALLOCATION"
        # and the corresponding labels appear immediately after it until "基金經理報告" / "十大投資項目".
        alloc_accum = {k: 0.0 for k in STANDARD_FACTORS}
        before_alloc, after_alloc = text.split("資產分布 | ASSET ALLOCATION", 1)
        before_lines = [ln.strip() for ln in before_alloc.splitlines() if ln.strip()]
        pct_vals: list[float] = []
        for ln in reversed(before_lines):
            m_pct = re.fullmatch(r"(-?\d+(?:\.\d+)?)%", ln)
            if m_pct:
                pct_vals.append(float(m_pct.group(1)))
            else:
                if pct_vals:
                    break
        pct_vals.reverse()

        after_lines = [ln.strip() for ln in after_alloc.splitlines() if ln.strip()]
        alloc_labels: list[str] = []
        for ln in after_lines:
            if any(stop in ln for stop in ("基金經理報告", "FUND MANAGER", "十大投資項目", "TOP TEN", "基金表現")):
                break
            alloc_labels.append(ln)
            if len(alloc_labels) >= len(pct_vals):
                break

        raw_breakdown: dict[str, float] = {}
        for lbl, pct in zip(alloc_labels, pct_vals):
            raw_breakdown[lbl] = pct
            map_label_to_factors(lbl, pct, alloc_accum, default_non_cash_factor=default_factor)

        normalized_alloc = orthogonalize_asia_allocation(
            normalize_allocation(alloc_accum), f"{fund_name_zh} {fund_name_en}"
        )
        slug = re.sub(r"[^a-z0-9]+", "_", fund_name_en.lower()).strip("_") or f"page_{page_idx + 1}"

        parsed_funds.append(
            {
                "id": f"aia_{slug}",
                "trustee": "AIA",
                "isActiveAccount": True,
                "fundName": fund_name_zh,
                "fundNameEn": fund_name_en,
                "ferPct": fer_pct if fer_pct is not None else 0.95,
                "alphaScore": 0.0,
                "alphaSource": "unverified",
                "latestNav": latest_nav,
                "allocation": normalized_alloc,
                "rawAllocationLabels": raw_breakdown,
                "asOf": as_of,
                "sourcePdfPage": page_idx + 1,
            }
        )

    return parsed_funds


def parse_generic_trustee_pdf(pdf_path: Path, trustee: str, is_active: bool) -> list[dict[str, Any]]:
    """
    Generic template parser for HSBC, BOCI-Prudential, Manulife, and Sun Life quarterly Fact Sheet PDFs.
    Extracts FER (%) and line-matched regional percentages (e.g. 'North America Equities 96.4%').
    """
    reader = PdfReader(str(pdf_path))
    results: list[dict[str, Any]] = []
    for idx, page in enumerate(reader.pages):
        text = page.extract_text() or ""
        fer_m = re.search(r"(?:FER|Fund Expense Ratio|基金開支比率)[^\d]{0,20}(\d+\.\d+)\s*%", text, re.IGNORECASE)
        if not fer_m:
            continue
        fer_pct = round(float(fer_m.group(1)), 2)
        alloc_accum = {k: 0.0 for k in STANDARD_FACTORS}
        for line in text.splitlines():
            m_pair = re.search(r"([A-Za-z\u4e00-\u9fff\s/\(\)\-]{3,40})\s+(\d{1,3}(?:\.\d{1,2})?)\s*%", line)
            if m_pair:
                lbl, pct_s = m_pair.group(1).strip(), float(m_pair.group(2))
                if 0.0 < pct_s <= 100.0 and not any(x in lbl.lower() for x in ("fer", "ratio", "return", "year", "risk")):
                    map_label_to_factors(lbl, pct_s, alloc_accum)

        first_line = next((ln.strip() for ln in text.splitlines() if ln.strip()), f"{trustee} Fund {idx + 1}")
        results.append(
            {
                "id": f"{trustee.lower().replace('-', '_')}_p{idx + 1}",
                "trustee": trustee,
                "isActiveAccount": is_active,
                "fundName": first_line[:60],
                "ferPct": fer_pct,
                "alphaScore": 0.0,
                "allocation": normalize_allocation(alloc_accum),
                "asOf": extract_as_of_date(text),
                "sourcePdfPage": idx + 1,
            }
        )
    return results


def merge_into_universe(parsed_records: list[dict[str, Any]], universe_path: Path) -> int:
    """Update matching funds in mpf_universe.json with freshly parsed FER, allocation, and asOf date."""
    universe = json.loads(universe_path.read_text(encoding="utf-8"))
    updated = 0
    for rec in parsed_records:
        for fund in universe:
            if fund["trustee"] != rec["trustee"]:
                continue
            if fund["fundName"] == rec["fundName"] or (
                rec.get("fundNameEn") and fund.get("fundNameEn", "").lower() == rec["fundNameEn"].lower()
            ):
                fund["ferPct"] = rec["ferPct"]
                fund["allocation"] = rec["allocation"]
                fund["asOf"] = rec["asOf"]
                updated += 1
                break
    universe_path.write_text(json.dumps(universe, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return updated


def main() -> int:
    parser = argparse.ArgumentParser(description="Parse Quarterly HK MPF Fact Sheet PDF into mpf_universe.json schema.")
    parser.add_argument("--pdf", type=Path, default=DEFAULT_PDF, help="Path to Fact Sheet PDF.")
    parser.add_argument(
        "--trustee",
        default="AIA",
        choices=["AIA", "HSBC", "BOCI-Prudential", "Manulife", "Sun Life", "BCT"],
        help="Trustee parser profile.",
    )
    parser.add_argument("--output", type=Path, default=BASE_DIR / "reports" / "parsed_factsheet_preview.json")
    parser.add_argument("--merge-universe", action="store_true", help="Merge parsed FER & allocations into data/mpf_universe.json.")
    args = parser.parse_args()

    if not args.pdf.exists():
        raise FileNotFoundError(f"PDF not found: {args.pdf}")

    is_active = args.trustee in ("AIA", "HSBC", "BOCI-Prudential")
    if args.trustee == "AIA":
        records = parse_aia_factsheet_pdf(args.pdf)
    else:
        records = parse_generic_trustee_pdf(args.pdf, args.trustee, is_active)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"Parsed {len(records)} funds from {args.pdf.name} (trustee={args.trustee}):")
    for r in records[:10]:
        top_factors = sorted(((k, v) for k, v in r["allocation"].items() if v >= 0.01), key=lambda x: -x[1])
        alloc_str = ", ".join(f"{k}:{v*100:.0f}%" for k, v in top_factors[:4])
        print(f"  - {r['fundName']} | FER={r['ferPct']:.2f}% | AsOf={r['asOf']} | {alloc_str}")
    if len(records) > 10:
        print(f"  ... ({len(records) - 10} more funds saved to {args.output})")

    if args.merge_universe:
        n = merge_into_universe(records, DEFAULT_UNIVERSE)
        print(f"Merged {n} matched funds into {DEFAULT_UNIVERSE}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
