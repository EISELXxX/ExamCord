"""Fixed forms derived from the published bank. Never sample on resume."""
from collections import defaultdict
from dataclasses import dataclass
from datetime import timedelta

from django.utils import timezone

from .models import Question

PILOT = ("number-systems", "logic")


@dataclass(frozen=True)
class AssessmentDefinition:
    purpose: str
    mode: str
    number: int
    questions: tuple


def definitions(topics, *, summary=False):
    topics = {t.pk: t for t in topics}
    pool = defaultdict(list)
    seen, texts = set(), set()
    bank = Question.objects.filter(topic_id__in=topics, published=True, mode__in=("quiz", "test")).order_by("pk")
    if summary:
        bank = bank.only("topic_id", "mode", "kind", "context", "text", "family")
    else:
        bank = bank.select_related("skill")
    for q in bank:
        text = " ".join((q.context + " " + q.text).casefold().split())
        if q.family in seen or text in texts:
            continue
        seen.add(q.family)
        texts.add(text)
        q.topic = topics[q.topic_id]
        pool[q.topic_id, q.mode].append(q)
    forms, reserve = {}, {}
    for pk, topic in topics.items():
        quizzes = pool[pk, "quiz"]
        tests = pool[pk, "test"]
        for i in range(3):
            batch = quizzes[5*i:5*i+5]
            if len(batch) == 5:
                forms[pk, "quiz", i+1] = AssessmentDefinition("practice", "quiz", i+1, tuple(batch))
        if len(tests) >= 10:
            forms[pk, "test", 1] = AssessmentDefinition("practice", "test", 1, tuple(tests[:10]))
        if topic.code in PILOT and topic.subject_id == "informatics":
            reserve[topic.code] = [q for q in tests[10:] + quizzes[15:] if q.kind == "single"][:5]
    mini = tuple(q for code in PILOT for q in reserve.get(code, []))
    if len(mini) == 10:
        forms[None, "test", 1] = AssessmentDefinition("mini", "test", 1, mini)
    return forms


def proficiency(history, results):
    cutoff = timezone.now() - timedelta(days=90)
    observations = defaultdict(dict)
    skills = {}
    for attempt, result in sorted(zip(history, results), key=lambda pair: (pair[0].finished_at, pair[0].pk), reverse=True):
        if attempt.finished_at < cutoff:
            break
        for q, item in zip(attempt.questions, result["items"]):
            for skill in q.get("skills", []):
                skills[skill["id"]] = dict(skill, topicId=q["topic"])
                if not q["assisted"] and len(observations[skill["id"]]) < 20:
                    observations[skill["id"]].setdefault(q["family"], item["score"] / item["maxScore"])
    for key, skill in skills.items():
        samples = observations[key].values()
        n = len(samples)
        skill.update(n=n, percent=round(100 * (sum(samples)+1)/(n+2), 1) if n >= 5 else None)
    return sorted(skills.values(), key=lambda s: s["percent"] if s["percent"] is not None else 101)
