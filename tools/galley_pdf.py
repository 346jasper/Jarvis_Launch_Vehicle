"""Builds galley/meal-plan.pdf from data/galley-plan.json (the same file the Galley page reads).

Run from the repo root after any change to the plan:  python3 tools/galley_pdf.py
Needs reportlab (pip install reportlab). Totals use the same rule as js/galley.js: each person's day
is every meal whose "who" includes them; sums are rounded to 0.1.
"""
import json
import os
import sys

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "galley-plan.json")
OUT = os.path.join(ROOT, "galley", "meal-plan.pdf")
KEYS = ("kcal", "p", "c", "f")

INK = colors.HexColor("#15181d")
INK2 = colors.HexColor("#5a6270")
LINE = colors.HexColor("#cfd4db")
HEAD = colors.HexColor("#e2e5ea")
BADGE = {"H": "#a01d48", "J": "#1d4ea0", "": "#5a6270"}


def total(items):
    return {k: round(sum(it[k] for it in items), 1) for k in KEYS}


def day_totals(plan):
    out = {}
    for person in plan["people"]:
        items = [it for m in plan["meals"] if person["id"] in m["who"] for it in m["items"]]
        out[person["id"]] = total(items)
    return out


def g(x):
    s = f"{x:.1f}"
    return (s[:-2] if s.endswith(".0") else s) + " g"


def who_label(plan, who):
    if len(who) == len(plan["people"]):
        return "Both", ""
    names = [p["name"] for p in plan["people"] if p["id"] in who]
    return " + ".join(names), (who[0] if len(who) == 1 else "")


def build(plan, out_path):
    st = {
        "title": ParagraphStyle("title", fontName="Helvetica-Bold", fontSize=20, leading=24, textColor=INK),
        "sub": ParagraphStyle("sub", fontName="Helvetica", fontSize=10, leading=13, textColor=INK2),
        "meal": ParagraphStyle("meal", fontName="Helvetica-Bold", fontSize=12, leading=15, textColor=INK),
        "cell": ParagraphStyle("cell", fontName="Helvetica", fontSize=9.5, leading=12, textColor=INK),
        "num": ParagraphStyle("num", fontName="Helvetica", fontSize=9.5, leading=12, textColor=INK, alignment=TA_RIGHT),
        "note": ParagraphStyle("note", fontName="Helvetica", fontSize=8, leading=10.5, textColor=INK2, leftIndent=8, bulletIndent=0),
    }
    doc = SimpleDocTemplate(out_path, pagesize=letter, leftMargin=0.6 * inch, rightMargin=0.6 * inch,
                            topMargin=0.45 * inch, bottomMargin=0.45 * inch,
                            title=plan["title"], author="Launch Vehicle · The Galley")
    width = letter[0] - 1.2 * inch
    story = [Paragraph(plan["title"], st["title"]),
             Paragraph(f"Same meals, same amounts, every day. Updated {plan['updated']}.", st["sub"]),
             Spacer(1, 10)]

    # Daily totals, one row per person.
    totals = day_totals(plan)
    rows = [["", "Calories", "Protein", "Carbs", "Fat"]]
    for person in plan["people"]:
        t = totals[person["id"]]
        rows.append([person["name"], f"{round(t['kcal']):,} kcal", g(t["p"]), g(t["c"]), g(t["f"])])
    tt = Table(rows, colWidths=[width * 0.24] + [width * 0.19] * 4)
    tt.setStyle(TableStyle([
        ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 9), ("TEXTCOLOR", (0, 0), (-1, 0), INK2),
        ("FONT", (0, 1), (-1, -1), "Helvetica", 11), ("FONT", (0, 1), (0, -1), "Helvetica-Bold", 11),
        ("FONT", (1, 1), (1, -1), "Helvetica-Bold", 11),
        ("ALIGN", (1, 0), (-1, -1), "RIGHT"), ("LINEBELOW", (0, 0), (-1, 0), 0.8, LINE),
        ("LINEBELOW", (0, 1), (-1, -2), 0.4, LINE), ("BACKGROUND", (0, 0), (-1, 0), HEAD),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story += [tt, Spacer(1, 8)]

    # One table for all meals: a column header once, then per meal a name row, its foods and a total row.
    cw = [width * 0.46, width * 0.14, width * 0.10, width * 0.10, width * 0.10, width * 0.10]
    rows = [["Food", "Amount", "kcal", "Protein", "Carbs", "Fat"]]
    style = [
        ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 8), ("TEXTCOLOR", (0, 0), (-1, 0), INK2),
        ("BACKGROUND", (0, 0), (-1, 0), HEAD),
        ("FONT", (0, 1), (-1, -1), "Helvetica", 9.5),
        ("ALIGN", (1, 0), (-1, -1), "RIGHT"), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]
    for m in plan["meals"]:
        label, wid = who_label(plan, m["who"])
        t = total(m["items"])
        r = len(rows)
        rows.append([Paragraph(m["name"], st["meal"]), "", "", "", "",
                     Paragraph(f'<font color="{BADGE[wid]}"><b>{label}</b></font>', st["num"])])
        style += [("SPAN", (0, r), (4, r)), ("TOPPADDING", (0, r), (-1, r), 7 if r > 1 else 4)]
        for it in m["items"]:
            rows.append([Paragraph(it["food"], st["cell"]), it["amt"], str(it["kcal"]), g(it["p"]), g(it["c"]), g(it["f"])])
            style += [("LINEABOVE", (0, len(rows) - 1), (-1, len(rows) - 1), 0.4, LINE),
                      ("FONT", (1, len(rows) - 1), (1, len(rows) - 1), "Helvetica-Bold", 9.5)]
        rows.append(["Meal total", "", str(round(t["kcal"])), g(t["p"]), g(t["c"]), g(t["f"])])
        style += [("LINEABOVE", (0, len(rows) - 1), (-1, len(rows) - 1), 0.8, INK2),
                  ("FONT", (0, len(rows) - 1), (-1, len(rows) - 1), "Helvetica-Bold", 9.5)]
    mt = Table(rows, colWidths=cw, repeatRows=1)
    mt.setStyle(TableStyle(style))
    story.append(mt)

    story.append(Spacer(1, 4))
    for n in plan["notes"]:
        story.append(Paragraph(n, st["note"], bulletText="•"))
    doc.build(story)
    return totals


if __name__ == "__main__":
    with open(SRC, encoding="utf-8") as fh:
        plan = json.load(fh)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    totals = build(plan, OUT)
    for pid, t in totals.items():
        print(pid, t)
    print("wrote", os.path.relpath(OUT, ROOT))
    sys.exit(0)
