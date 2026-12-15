#!/usr/bin/env python3
"""Build dated reply ZIP (YY_MM_DD_service_card_account.pdf) from NIPA_AI구독_결제내역.xlsx."""

import argparse
import datetime
import json
import os
import re
import sys
import zipfile
from pathlib import Path
import openpyxl
import pypdf
from PIL import Image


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


def extract_hyperlink_path(cell_val):
    if not isinstance(cell_val, str):
        return None
    m = re.match(r'^=HYPERLINK\("([^"]+)"', cell_val)
    return m.group(1) if m else cell_val


def find_matching_receipt_pdf(invoice_pdf_path):
    """Find Receipt-*.pdf in the same directory matching the Invoice number."""
    folder = os.path.dirname(invoice_pdf_path)
    base_name = os.path.basename(invoice_pdf_path)
    m = re.match(r"Invoice-([A-Z0-9]+-\d+)\.pdf$", base_name, re.I)
    if not m:
        return None
    inv_code = m.group(1).replace("-", " ")
    for fn in os.listdir(folder):
        if fn.lower().startswith("receipt-") and fn.lower().endswith(".pdf"):
            cand = os.path.join(folder, fn)
            try:
                txt = pypdf.PdfReader(cand).pages[0].extract_text()
                if inv_code in txt.replace("-", " "):
                    return cand
            except Exception:
                continue
    return None


def merge_pdfs(src_list, dst_path):
    writer = pypdf.PdfWriter()
    for src in src_list:
        for p in pypdf.PdfReader(src).pages:
            writer.add_page(p)
    with open(dst_path, "wb") as f:
        writer.write(f)


def png_to_pdf(png_path, dst_path):
    img = Image.open(png_path).convert("RGB")
    img.save(dst_path, "PDF", resolution=150.0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", required=True, help="Target month YYYY-MM or YYYY_MM")
    ap.add_argument("--date", default=datetime.date.today().strftime("%y%m%d"), help="ZIP date tag YYMMDD")
    ap.add_argument("--exclude", nargs="*", default=[], help="Account names to exclude")
    ap.add_argument("--base", default=DEFAULT_BASE)
    args = ap.parse_args()
    if not args.base:
        sys.exit("Missing --base (or set NIPA_BILLING_BASE_DIR / ~/.secrets/skills/nipa-billing.json)")

    sheet_name = args.month.replace("-", "_")
    excel_path = os.path.join(args.base, DEFAULT_EXCEL_FILE)
    wb = openpyxl.load_workbook(excel_path, data_only=False)
    if sheet_name not in wb.sheetnames:
        sys.exit(f"Sheet not found: {sheet_name}")

    ws = wb[sheet_name]
    out_dir = os.path.join(args.base, f"회신_인보이스_영수증_{args.date}")
    os.makedirs(out_dir, exist_ok=True)
    excludes = {x.lower() for x in args.exclude}

    created = []
    for r in range(3, ws.max_row + 1):
        dt = ws.cell(r, 1).value
        if dt in (None, "원화 합계", "달러 합계", "합계"):
            continue
        svc = str(ws.cell(r, 2).value or "").strip().lower()
        acc = str(ws.cell(r, 3).value or "").strip()
        if acc.lower() in excludes:
            continue
        card = ws.cell(r, 7).value
        card_str = f"{int(card):04d}" if isinstance(card, (int, float)) else str(card or "0000")
        rel_path = extract_hyperlink_path(ws.cell(r, 8).value)
        if not rel_path:
            continue

        src_path = os.path.join(args.base, rel_path.replace("/", os.sep))
        if not os.path.exists(src_path):
            print("WARNING missing file:", src_path)
            continue

        # Date format YY_MM_DD
        dm = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(dt))
        date_tag = f"{dm.group(1)[2:]}_{dm.group(2)}_{dm.group(3)}" if dm else str(dt).replace("/", "_").replace("-", "_")
        out_name = f"{date_tag}_{svc}_{card_str}_{acc.lower()}.pdf"
        dst_path = os.path.join(out_dir, out_name)

        if src_path.lower().endswith(".pdf"):
            rec_pdf = find_matching_receipt_pdf(src_path)
            pdfs = [src_path, rec_pdf] if rec_pdf else [src_path]
            merge_pdfs(pdfs, dst_path)
        else:
            png_to_pdf(src_path, dst_path)
        created.append(dst_path)

    zip_path = os.path.join(args.base, f"회신_인보이스_영수증_{args.date}.zip")
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(created):
            zf.write(p, arcname=os.path.basename(p))

    print("ZIP_CREATED:", zip_path)
    for p in sorted(created):
        print("  -", os.path.basename(p))


if __name__ == "__main__":
    main()
