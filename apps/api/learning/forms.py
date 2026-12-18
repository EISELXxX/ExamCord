"""Fixed forms derived from the published bank. Never sample on resume."""
from collections import defaultdict
from dataclasses import dataclass
from datetime import timedelta

from django.utils import timezone

from .access import HISTORY
from .models import Question

PILOT = ("number-systems", "logic")


@dataclass(frozen=True)
class AssessmentDefinition:
    purpose: str
    mode: str
    number: int
    questions: tuple


def distribute(items, size):
    """Keep a full first form. Balance the tail and separate related questions."""
    if len(items) < size:
        return []
    groups = defaultdict(list)
    for q in items:
        groups[q.family].append(q)
    count = max((len(items) + size - 1) // size, max(map(len, groups.values())))
    batches = [[] for _ in range(count)]
    if count == 1:
        return [items]
    first = min(size, len(groups), len(items) - count + 1)
    base, extra = divmod(len(items) - first, count - 1)
    capacities = [first] + [base + int(i < extra) for i in range(count-1)]
    # If many families need every slot, even out capacities instead.
    if any(len(g) > 1 for g in groups.values()):
        base, extra = divmod(len(items), count)
        capacities = [base + int(i < extra) for i in range(count)]
    for family in sorted(groups.values(), key=len, reverse=True):
        available = set(range(count))
        for q in family:
            def priority(i):
                batch = batches[i]
                remaining = capacities[i] - len(batch)
                return (-remaining if len(family) > 1 else 0,
                        sum(x.skill_id == q.skill_id for x in batch),
                        sum(x.kind == q.kind for x in batch), -remaining, i)
            i = min((j for j in available if len(batches[j]) < capacities[j]), key=priority)
            batches[i].append(q)
            available.remove(i)
    return batches


def definitions(topics, *, summary=False):
    topics = {t.pk: t for t in topics}
    pool, candidates = defaultdict(list), defaultdict(list)
    seen, texts = set(), set()
    bank = Question.objects.filter(topic_id__in=topics, published=True, mode__in=("quiz", "test")).order_by("pk")
    if summary and all(t.subject_id == HISTORY for t in topics.values()):
        bank = bank.only("topic_id", "mode", "family")
    elif summary:
        bank = bank.only("topic_id", "mode", "kind", "context", "text", "family", "skill_id")
    else:
        bank = bank.select_related("skill")
    for q in bank:
        q.topic = topics[q.topic_id]
        pool[q.topic_id, q.mode].append(q)
        if q.topic.subject_id == HISTORY:
            continue
        # Preserve the original mini selection, including its deduplication order.
        text = " ".join((q.context + " " + q.text).casefold().split())
        if q.family not in seen and text not in texts:
            seen.add(q.family)
            texts.add(text)
            candidates[q.topic_id, q.mode].append(q)
    reserve = {}
    for pk, topic in topics.items():
        if topic.code in PILOT and topic.subject_id == "informatics":
            tail = candidates[pk, "test"][10:] + candidates[pk, "quiz"][15:]
            reserve[topic.code] = [q for q in tail if q.kind == "single"][:5]
    mini = tuple(q for code in PILOT for q in reserve.get(code, []))
    forms, reserved = {}, set()
    if len(mini) == 10:
        forms[None, "test", 1] = AssessmentDefinition("mini", "test", 1, mini)
        reserved = {q.pk for q in mini}
    for (pk, mode), items in pool.items():
        practice = [q for q in items if q.pk not in reserved]
        if topics[pk].subject_id == HISTORY and topics[pk].code.startswith("KZH-"):
            # Stable slots keep the two passages together and keep cross-topic dates separate.
            letter, count, size = ("Q", 6, 5) if mode == "quiz" else ("T", 3, 20)
            lookup = {q.family: q for q in practice}
            batches = []
            for number in range(1, count + 1):
                prefix = f"{topics[pk].code}-{letter}{number:02}-"
                keys = [prefix + f"{n:02}" for n in range(1, size + 1)]
                if not all(key in lookup for key in keys):
                    break  # form sizes use consecutive indices
                batches.append([lookup[key] for key in keys])
        elif topics[pk].subject_id == HISTORY:
            # History V2 is published in authored form order.
            size = 5 if mode == "quiz" else 20
            batches = [practice[j:j + size] for j in range(0, len(practice), size)]
        else:
            batches = distribute(practice, 5 if mode == "quiz" else 10)
        for i, batch in enumerate(batches, 1):
            forms[pk, mode, i] = AssessmentDefinition("practice", mode, i, tuple(batch))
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
