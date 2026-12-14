"""Score only human transcriptions. Missing measurements stay missing."""
from math import ceil, isfinite
import json
from pathlib import Path
import re
from unicodedata import normalize

from rapidfuzz.distance import Levenshtein

CLASSES = ("ru", "kk", "formula", "code", "table", "handwriting")


def performance(report):
    """Recognition timings only. They cannot establish transcription quality."""
    pages = {(f["sha256"], p["number"]): p for f in report["files"]
             for p in f["pages"] if p["engine"] == "tesseract"}
    if not pages:
        return {"pages": 0}
    times = sorted(p["elapsed_ms"] for p in pages.values())
    return dict(pages=len(times), p50_ms=times[ceil(len(times)*.5)-1],
                p95_ms=times[ceil(len(times)*.95)-1], sum_ms=sum(times),
                peak_bytes=max(p["peak_bytes"] for p in pages.values()),
                review=sum(bool(p["review"]) for p in pages.values()),
                empty=sum(not p["text"].strip() for p in pages.values()))


def normalized(text):
    return normalize("NFC", text.replace("\r\n", "\n")).strip()


def review_sheet(report, path):
    """Offline worksheet. Only locally generated digests may select an image."""
    seen, pages = set(), []
    for f in report["files"]:
        for p in f["pages"]:
            key = (f["sha256"], p["number"])
            if key in seen or p["engine"] != "tesseract":
                continue
            seen.add(key)
            if not re.fullmatch("[0-9a-f]{64}", p["preview_sha256"]):
                raise ValueError("Некорректный идентификатор снимка.")
            pages.append(dict(sha256=key[0], page=key[1], name=f["name"], text=p["text"],
                              preview=p["preview_sha256"], confidence=p["confidence"]))
    template = Path(__file__).with_name("review.html").read_text("utf8")
    data = json.dumps(pages, ensure_ascii=True).replace("<", "\\u003c")
    path.write_text(template.replace("/*PAGES*/", data), encoding="utf8")


def describe(rows):
    if not rows:
        return {"pages": 0, "status": "unverified"}
    times = sorted(row["elapsed_ms"] for row in rows)
    def total(key):
        return None if any(r[key] is None for r in rows) else sum(r[key] for r in rows)
    return dict(pages=len(rows), cer=sum(r["errors"] for r in rows) / total("chars"),
                p50_ms=times[ceil(len(rows)*.5)-1], p95_ms=times[ceil(len(rows)*.95)-1],
                peak_bytes=max(r["peak_bytes"] for r in rows), minutes=total("minutes"),
                critical_errors=total("critical_errors"), critical_total=total("critical_total"))


def evaluate(report, truth):
    pages = {(f["sha256"], p["number"]): p for f in report["files"] for p in f["pages"]}
    rows = []
    for row in truth:
        key = (row["sha256"], row["page"])
        page = pages.pop(key, None)
        if not page or row["class"] not in CLASSES or page["engine"] != "tesseract":
            raise ValueError("Неизвестная, повторная или нераспознанная страница.")
        reference = normalized(row["text"])
        minutes = row.get("minutes")
        errors, count = row.get("critical_errors"), row.get("critical_total")
        if (not reference or len(reference) > 100000 or
                minutes is not None and (type(minutes) not in (float, int) or not isfinite(minutes) or minutes <= 0) or
                (errors, count) != (None, None) and
                (type(errors) is not int or type(count) is not int or not 0 <= errors <= count)):
            raise ValueError("Проверьте эталон и измерения.")
        rows.append(dict(sha256=key[0], page=key[1], group=row["class"], critical_errors=errors, critical_total=count, minutes=minutes,
                         chars=len(reference), errors=Levenshtein.distance(reference, normalized(page["text"])),
                         elapsed_ms=page["elapsed_ms"], peak_bytes=page["peak_bytes"]))
    groups = {g: describe([r for r in rows if r["group"] == g]) for g in CLASSES}
    return dict(total=describe(rows), groups=groups, measurements=rows, performance=performance(report), tokens=0, usd=0,
                complete=all(group["pages"] >= 5 and group["minutes"] is not None and
                             group["critical_errors"] is not None and group["critical_total"] > 0 for group in groups.values()))
