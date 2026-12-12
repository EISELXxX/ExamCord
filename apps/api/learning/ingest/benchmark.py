"""Score only human transcriptions. Missing measurements stay missing."""
from math import ceil, isfinite
from unicodedata import normalize

from rapidfuzz.distance import Levenshtein

CLASSES = ("ru", "kk", "formula", "code", "table", "handwriting")


def normalized(text):
    return normalize("NFC", text.replace("\r\n", "\n")).strip()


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
        if not page or row["class"] not in CLASSES or page["engine"] == "manual":
            raise ValueError("Неизвестная, повторная или нераспознанная страница.")
        reference = normalized(row["text"])
        minutes = row.get("minutes")
        errors, count = row.get("critical_errors"), row.get("critical_total")
        if (not reference or len(reference) > 100000 or
                minutes is not None and (not isfinite(minutes) or minutes < 0) or
                (errors, count) != (None, None) and
                (type(errors) is not int or type(count) is not int or not 0 <= errors <= count)):
            raise ValueError("Проверьте эталон и измерения.")
        rows.append(dict(group=row["class"], critical_errors=errors, critical_total=count, minutes=minutes,
                         chars=len(reference), errors=Levenshtein.distance(reference, normalized(page["text"])),
                         elapsed_ms=page["elapsed_ms"], peak_bytes=page["peak_bytes"]))
    groups = {g: describe([r for r in rows if r["group"] == g]) for g in CLASSES}
    return dict(total=describe(rows), groups=groups, tokens=0, usd=0,
                complete=all(group["pages"] >= 5 and group["minutes"] is not None and
                             group["critical_errors"] is not None for group in groups.values()))
