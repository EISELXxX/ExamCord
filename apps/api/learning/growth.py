"""Account activity and course-specific evidence are intentionally separate."""
from collections import defaultdict
from datetime import timedelta

from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone

from .assessment import result
from .models import Attempt, Review


def rewards(user):
    cards = Review.objects.filter(user=user).annotate(
        day=TruncDate(Coalesce("received_at", "at"))
    ).values_list("day", "card_id").distinct()
    days = {d for d, _ in cards}
    solved, tried, quizzes, tests = set(), set(), set(), set()
    perfect = maximum = False
    for a in Attempt.objects.filter(user=user, finished_at__isnull=False).exclude(answers={}).prefetch_related(
            "corrections__item__revision"):
        if not a.questions:
            continue
        report = result(a)
        complete = True
        count = 0
        for q, item in zip(a.questions, report["items"]):
            if not any(item["answer"]) or (q.get("assisted") and a.mode != "quiz"):
                complete = False
                continue
            count += 1
            family = (a.subject_id, q.get("family") or q["id"])
            tried.add(family)
            if item["score"] == item["maxScore"]:
                solved.add(family)
        if count:
            days.add(timezone.localdate(a.finished_at))
        if complete:
            if a.mode == "quiz":
                quizzes.add((a.subject_id, a.topic_id, a.form))
            if a.mode == "test":
                tests.add((a.subject_id, a.topic_id, a.form))
                perfect |= count >= 10 and report["score"] == report["maxScore"]
            if a.mode == "exam" and all(q.get("fresh") and not q.get("thematic") for q in a.questions):
                maximum |= report["score"] == report["maxScore"] == 50
    run = best = 0
    for day in sorted(days):
        run = run + 1 if day - timedelta(days=1) in days else 1
        best = max(best, run)
    today = timezone.localdate()
    streak = run if days and max(days) >= today - timedelta(days=1) else 0
    progress = {
        "beta": (int(hasattr(user, "beta_access")), 1),
        "start": (len(tried), 1), "quiz": (len(quizzes), 3), "test": (len(tests), 5),
        "perfect": (int(perfect), 1), "ace": (int(maximum), 1),
        "cards": (len(cards), 25), "memory": (len(cards), 500),
        "week": (best, 7), "month": (best, 30),
        "solver": (len(solved), 50), "expert": (len(solved), 250),
    }
    return dict(xp=2*len(tried)+3*len(solved)+len(cards), streak=streak,
                badges={k: [min(v, goal), goal] for k, (v, goal) in progress.items()},
                tried=len(tried), solved=len(solved), cards=len(cards))


def evidence(history, results, topics):
    cutoff = timezone.now() - timedelta(days=90)
    rows = defaultdict(dict)
    allowed = {t["id"] for t in topics}
    for a, report in sorted(zip(history, results), key=lambda x: (x[0].finished_at, x[0].pk), reverse=True):
        if a.finished_at < cutoff:
            break
        for q, item in zip(a.questions, report["items"]):
            topic = q.get("topic")
            if topic not in allowed or q.get("assisted") or not item["maxScore"]:
                continue
            samples = rows[topic]
            if len(samples) < 20:
                samples.setdefault(q.get("family") or q["id"], (item["score"]/item["maxScore"], a.pk))
    out = []
    for topic, samples in rows.items():
        n = len(samples)
        lost = sum(1-x for x, _ in samples.values())
        error = next((pk for x, pk in samples.values() if x < 1), None)
        out.append(dict(topic=topic, n=n, percent=round(100*(1-lost/n)), error=error))
    return sorted(out, key=lambda s: (s["n"]<5, s["percent"], -s["n"]))
