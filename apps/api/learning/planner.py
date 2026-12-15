"""Five-subject ENT plans. Manual estimates never enter assessed progress."""
from datetime import date, timedelta

from django.utils import timezone

from .access import CourseAccess, subjects_for
from .assessment import result
from .models import StudySettings


def planner(user, scope):
    codes = subjects_for(scope.track)
    settings = getattr(user, "studysettings", None)
    stored = settings.plan if settings else {}
    plan = stored if stored.get("track") == scope.track else {}
    grants = {g.subject_id: g for g in scope.choices}
    catalog = {entry["code"]: entry["title"] for entry in scope.catalog()}
    rows = []
    for code, maximum in zip(codes, (50, 50, 20, 10, 10)):
        if code not in catalog:
            return None
        samples = []
        if code in grants:
            history = CourseAccess(scope.track, grants[code]).attempts().filter(
                mode="exam", finished_at__gte=timezone.now()-timedelta(days=90)
            ).prefetch_related("corrections__item__revision").order_by("-finished_at", "-pk")
            for attempt in history[:20]:
                if not all(q.get("fresh") and not q.get("assisted") and not q.get("thematic") for q in attempt.questions):
                    continue
                report = result(attempt)
                if report["maxScore"] == maximum:
                    samples.append(report["score"])
                if len(samples) == 5:
                    break
        rows.append(dict(code=code, title=catalog[code], max=maximum,
                         min=3 if maximum == 10 else 5, samples=samples))
    return dict(rows=rows, plan=plan or None, version=stored.get("version", 0))


def valid(data, rows):
    def integer(x, low, high):
        return type(x) is int and low <= x <= high

    if not integer(data.get("target"), 21, 140):
        return False
    if any(not isinstance(data.get(k), list) or len(data[k]) != 5 for k in ("scores", "locked", "manual")):
        return False
    try:
        if data.get("date") != "":
            date.fromisoformat(data["date"])
    except (ValueError, KeyError, TypeError):
        return False
    for i, row in enumerate(rows):
        if not integer(data["scores"][i], row["min"], row["max"]) or type(data["locked"][i]) is not bool:
            return False
        if data["manual"][i] is not None and not integer(data["manual"][i], 0, row["max"]):
            return False
    return sum(data["scores"]) == data["target"]
