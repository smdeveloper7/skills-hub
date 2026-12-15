#!/usr/bin/env python3
"""Update NIPA_AI구독_결제내역.xlsx with collected monthly billing records."""

import argparse
import json
import os
import re
import sys
import openpyxl
from pathlib import Path
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter


def _load_billing_config():
    cfg_path = Path(os.environ.get("NIPA_BILLING_CONFIG") or (Path.home() / ".secrets" / "skills" / "nipa-billing.json"))
    if cfg_path.is_file():
        try:
            return json.loads(cfg_path.read_text(encoding="utf-8-sig"))
        except Exception:
            pass
    return {}


_CFG = _load_billing_config()
DEFAULT_BASE = os.environ.get("NIPA_BILLING_BASE_DIR") or _CFG.get("baseDir", "")
DEFAULT_EXCEL_FILE = os.environ.get("NIPA_BILLING_EXCEL_FILE") or _CFG.get("excelFile", "billing_records.xlsx")
FONT = "맑은 고딕"

f_title = Font(name=FONT, size=11, bold=True, color="1F4E78")
f_hdr = Font(name=FONT, size=10, bold=True, color="000000")
f_body = Font(name=FONT, size=10, bold=False, color="000000")
f_total = Font(name=FONT, size=10, bold=True, color="000000")
f_link = Font(name=FONT, size=10, bold=False, color="0563C1", underline="single")
f_sum_month = Font(name=FONT, size=10, bold=True, color="1F4E78")

fill_hdr = PatternFill("solid", fgColor="D9E1F2")
fill_total = PatternFill("solid", fgColor="F2F2F2")

thin = Side(style="thin", color="D0D0D0")
top_b = Side(style="thin", color="4472C4")
bot_b = Side(style="double", color="4472C4")
b_cell = Border(left=thin, right=thin, top=thin, bottom=thin)
b_total_mid = Border(left=thin, right=thin, top=top_b, bottom=thin)
b_total_end = Border(left=thin, right=thin, top=thin, bottom=bot_b)
b_total_single = Border(left=thin, right=thin, top=top_b, bottom=bot_b)

al_c = Alignment(horizontal="center", vertical="center")
al_l = Alignment(horizontal="left", vertical="center")
al_r = Alignment(horizontal="right", vertical="center")

HEADERS = ["결제일자", "서비스", "계정", "구독 내역", "통화", "결제금액", "카드번호", "영수증 파일"]
WIDTHS = {"A": 13, "B": 10, "C": 14, "D": 30, "E": 8, "F": 15, "G": 10, "H": 38}


def extract_hyperlink_path(cell_val):
    if not isinstance(cell_val, str):
        return None
    m = re.match(r'^=HYPERLINK\("([^"]+)"', cell_val)
    return m.group(1) if m else cell_val


def read_existing_rows(ws):
    rows = []
    for r in range(3, ws.max_row + 1):
        dt = ws.cell(r, 1).value
        if dt in (None, "원화 합계", "달러 합계", "합계"):
            continue
        dt_str = str(dt).strip()
        if not dt_str:
            continue
        rows.append({
            "date": dt_str,
            "service": ws.cell(r, 2).value,
            "account": ws.cell(r, 3).value,
            "description": ws.cell(r, 4).value,
            "currency": ws.cell(r, 5).value,
            "amount": ws.cell(r, 6).value,
            "card": ws.cell(r, 7).value,
            "relPath": extract_hyperlink_path(ws.cell(r, 8).value),
        })
    return rows


def dedup_key(rec):
    if rec.get("relPath"):
        return ("path", rec["relPath"].lower())
    return (
        "tuple",
        str(rec.get("date") or ""),
        str(rec.get("service") or "").lower(),
        str(rec.get("account") or "").lower(),
    )


def write_month_sheet(ws, sheet_name, records):
    ws.delete_rows(1, ws.max_row + 1)
    ws.views.sheetView[0].showGridLines = True
    yyyy, mm = sheet_name.split("_")
    ws["A1"] = f"{yyyy}년 {mm}월 AI 구독 결제내역"
    ws["A1"].font = f_title
    ws.row_dimensions[1].height = 24

    ws.row_dimensions[2].height = 24
    for ci, h in enumerate(HEADERS, 1):
        c = ws.cell(2, ci, h)
        c.font = f_hdr
        c.fill = fill_hdr
        c.alignment = al_c
        c.border = b_cell

    sorted_recs = sorted(records, key=lambda x: (str(x.get("date") or ""), str(x.get("service") or ""), str(x.get("account") or "")))
    n_rows = 8 if len(sorted_recs) == 0 else len(sorted_recs)

    for idx in range(n_rows):
        r = 3 + idx
        ws.row_dimensions[r].height = 22
        if idx < len(sorted_recs):
            rec = sorted_recs[idx]
            rel_path = rec.get("relPath")
            link_formula = None
            if rel_path:
                fname = os.path.basename(rel_path.replace("\\", "/"))
                link_formula = f'=HYPERLINK("{rel_path.replace(os.sep, "/")}","{fname}")'
            card_val = int(rec["card"]) if rec.get("card") not in (None, "") else None
            cur = rec.get("currency")
            vals = [
                rec.get("date"),
                rec.get("service"),
                rec.get("account"),
                rec.get("description"),
                cur,
                rec.get("amount"),
                card_val,
                link_formula,
            ]
        else:
            cur = None
            vals = [None] * 8

        for ci, v in enumerate(vals, 1):
            c = ws.cell(r, ci, v)
            c.font = f_link if (ci == 8 and v is not None) else f_body
            c.border = b_cell
            if ci in (1, 2, 3, 5, 7):
                c.alignment = al_c
            elif ci == 6:
                c.alignment = al_r
            else:
                c.alignment = al_l

            if ci == 6 and v is not None:
                c.number_format = "$#,##0" if cur == "달러" else "₩#,##0"
            elif ci == 7 and v is not None:
                c.number_format = "0000"

    end_r = 2 + n_rows
    krw_r = end_r + 1
    usd_r = end_r + 2

    ws.row_dimensions[krw_r].height = 23
    ws.cell(krw_r, 1, "원화 합계")
    ws.cell(krw_r, 6, f'=SUMIF(E3:E{end_r},"원화",F3:F{end_r})')
    for ci in range(1, 9):
        c = ws.cell(krw_r, ci)
        c.font = f_total
        c.fill = fill_total
        c.border = b_total_mid
        c.alignment = al_c if ci == 1 else (al_r if ci == 6 else al_l)
        if ci == 6:
            c.number_format = "₩#,##0"

    ws.row_dimensions[usd_r].height = 23
    ws.cell(usd_r, 1, "달러 합계")
    ws.cell(usd_r, 6, f'=SUMIF(E3:E{end_r},"달러",F3:F{end_r})')
    for ci in range(1, 9):
        c = ws.cell(usd_r, ci)
        c.font = f_total
        c.fill = fill_total
        c.border = b_total_end
        c.alignment = al_c if ci == 1 else (al_r if ci == 6 else al_l)
        if ci == 6:
            c.number_format = "$#,##0"

    for col, w in WIDTHS.items():
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A3"
    return end_r


def rebuild_summary_sheet(wb):
    month_tabs = sorted([s for s in wb.sheetnames if re.match(r"^\d{4}_\d{2}$", s)])
    if "요약" in wb.sheetnames:
        ws_sum = wb["요약"]
        ws_sum.delete_rows(1, ws_sum.max_row + 1)
    else:
        ws_sum = wb.create_sheet("요약", 0)

    ws_sum.views.sheetView[0].showGridLines = True
    ws_sum["A1"] = "NIPA AI 구독 월별 요약 (인보이스 기준)"
    ws_sum["A1"].font = f_title
    ws_sum.row_dimensions[1].height = 24

    sum_hdrs = ["월", "건수", "원화 합계(₩)", "달러 합계($)"]
    ws_sum.row_dimensions[2].height = 24
    for ci, h in enumerate(sum_hdrs, 1):
        c = ws_sum.cell(2, ci, h)
        c.font = f_hdr
        c.fill = fill_hdr
        c.alignment = al_c
        c.border = b_cell

    for idx, m in enumerate(month_tabs):
        r = 3 + idx
        ws_sum.row_dimensions[r].height = 22
        m_ws = wb[m]
        # Find row right before "원화 합계"
        end_r = 10
        for mr in range(3, m_ws.max_row + 1):
            if m_ws.cell(mr, 1).value == "원화 합계":
                end_r = mr - 1
                break
        vals = [
            m,
            f"=COUNTIF('{m}'!A3:A{end_r},\"<>\"&\"\")",
            f"=SUMIF('{m}'!E3:E{end_r},\"원화\",'{m}'!F3:F{end_r})",
            f"=SUMIF('{m}'!E3:E{end_r},\"달러\",'{m}'!F3:F{end_r})",
        ]
        for ci, v in enumerate(vals, 1):
            c = ws_sum.cell(r, ci, v)
            c.font = f_sum_month if ci == 1 else f_body
            c.border = b_cell
            if ci == 1:
                c.alignment = al_c
            elif ci == 2:
                c.alignment = al_c
                c.number_format = '#,##0"건"'
            elif ci == 3:
                c.alignment = al_r
                c.number_format = "₩#,##0"
            elif ci == 4:
                c.alignment = al_r
                c.number_format = "$#,##0"

    tr = 3 + len(month_tabs)
    ws_sum.row_dimensions[tr].height = 24
    ws_sum.cell(tr, 1, "합계")
    for ci in range(2, 5):
        col = get_column_letter(ci)
        ws_sum.cell(tr, ci, f"=SUM({col}3:{col}{tr-1})")
    for ci in range(1, 5):
        c = ws_sum.cell(tr, ci)
        c.font = f_total
        c.fill = fill_total
        c.border = b_total_single
        if ci == 1:
            c.alignment = al_c
        elif ci == 2:
            c.alignment = al_c
            c.number_format = '#,##0"건"'
        elif ci == 3:
            c.alignment = al_r
            c.number_format = "₩#,##0"
        elif ci == 4:
            c.alignment = al_r
            c.number_format = "$#,##0"

    for col, w in {"A": 12, "B": 10, "C": 18, "D": 16}.items():
        ws_sum.column_dimensions[col].width = w

    # Ensure tab ordering: 요약 -> sorted YYYY_MM -> any others
    ordered = ["요약"] + month_tabs + [s for s in wb.sheetnames if s not in month_tabs and s != "요약"]
    wb._sheets = [wb[s] for s in ordered]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", required=True, help="Target month YYYY-MM or YYYY_MM")
    ap.add_argument("--input", required=True, help="Path to collected JSON from collect_billing.mjs")
    default_excel = os.path.join(DEFAULT_BASE, DEFAULT_EXCEL_FILE) if DEFAULT_BASE else ""
    ap.add_argument("--excel", default=default_excel)
    ap.add_argument("--dry-run", action="store_true", help="Do not save workbook")
    args = ap.parse_args()
    if not args.excel:
        sys.exit("Missing --excel (or set NIPA_BILLING_BASE_DIR / ~/.secrets/skills/nipa-billing.json)")

    sheet_name = args.month.replace("-", "_")
    if not re.match(r"^\d{4}_\d{2}$", sheet_name):
        sys.exit(f"Invalid --month format: {args.month} (expected YYYY-MM)")

    with open(args.input, "r", encoding="utf-8-sig") as f:
        payload = json.load(f)
    new_records = payload.get("records", [])

    if os.path.exists(args.excel):
        try:
            wb = openpyxl.load_workbook(args.excel)
        except PermissionError:
            sys.exit(f"LOCKED: Excel이 파일을 열고 있습니다. 먼저 닫고 다시 실행해 주세요 ({args.excel})")
    else:
        wb = openpyxl.Workbook()
        wb.remove(wb.active)

    if sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        existing = read_existing_rows(ws)
    else:
        ws = wb.create_sheet(sheet_name)
        existing = []

    merged = {}
    for rec in existing:
        merged[dedup_key(rec)] = rec
    added = 0
    updated = 0
    for rec in new_records:
        k = dedup_key(rec)
        if k in merged:
            merged[k].update({kk: vv for kk, vv in rec.items() if vv is not None})
            updated += 1
        else:
            merged[k] = rec
            added += 1

    final_records = list(merged.values())
    write_month_sheet(ws, sheet_name, final_records)
    rebuild_summary_sheet(wb)

    print(json.dumps({
        "excel": args.excel,
        "sheet": sheet_name,
        "existingCount": len(existing),
        "added": added,
        "updated": updated,
        "totalRowsInSheet": len(final_records),
        "sheets": wb.sheetnames,
        "dryRun": args.dry_run,
    }, ensure_ascii=False, indent=2))

    if not args.dry_run:
        try:
            wb.save(args.excel)
            print("SAVED_OK:", args.excel)
        except PermissionError:
            sys.exit(f"LOCKED: Close Excel first and re-run ({args.excel})")


if __name__ == "__main__":
    main()
