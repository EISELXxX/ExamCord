"""Immutable attempt snapshots and automatic selection for the computer science exam."""
import hashlib
import random
from collections import Counter, defaultdict
from datetime import timedelta
from threading import Lock

from django.core.cache import cache
from django.utils import timezone

from .models import Question

RNG = random.SystemRandom()
_SOLVER_LOCK = Lock()


class AssessmentBlueprint:
    types = {"single": 25, "context": 5, "matching": 5, "multiple": 5}
    difficulty = {"A": 20, "B": 12, "C": 8}
    minutes = 80
    versions = 4
    points = 50


def max_points(kind):
    return 2 if kind in {"multiple", "matching"} else 1


def points(kind, correct, answer):
    if kind == "matching":
        return sum(1 for x, y in zip(correct, answer) if x == y)
    if kind != "multiple":
        return int(correct == answer)
    if set(correct) == set(answer):
        return 2
    hits = len(set(answer) & set(correct))
    misses = len(set(answer) - set(correct))
    return int(misses <= 1 and hits >= max(1, len(correct) - 1))


def feedback(q):
    return {"correct": q["correct"], "explanation": q["explanation"]}


def public(q):
    return {k: q[k] for k in ("id", "kind", "text", "context", "options", "pairs")}


def display_questions(questions):
    """Use only the approved wording revision for pre-edit date rounds. Keep scoring frozen."""
    from .access import HISTORY
    from .models import PublicationItem

    ids = {q["id"] for q in questions if q.get("subject") == HISTORY and q.get("revision") == 1
           and q.get("family", "").startswith("KZH-DATES-")}
    if not ids:
        return questions
    edits = dict(PublicationItem.objects.filter(
        publication__subject_id=HISTORY, draft__namespace="kzh-practice-2027",
        reason="kzh-copy-2027-01", operation="edit", base_version=1,
        revision__model="question", revision__version=2, revision__object_id__in=ids,
    ).values_list("revision__object_id", "revision__data"))
    return [dict(q, text=edit["text"], explanation=edit["explanation"])
            if (edit := edits.get(q["id"])) and edit["family"] == q["family"]
            and edit["correct"] == q["correct"] and edit["options"] == q["options"] else q
            for q in questions]


def snapshot(q, fresh, assisted=False):
    skill = q.skill
    curriculum = q.topic.program_id()
    return {
        "id": q.pk, "kind": q.kind, "text": q.text, "context": q.context,
        "options": q.options, "pairs": q.pairs, "correct": q.correct,
        "explanation": q.explanation, "family": q.family, "revision": q.version,
        "fresh": fresh, "assisted": assisted, "scoring": "v1",
        "subject": q.topic.subject_id, "curriculum": curriculum, "topic": q.topic_id,
        "skills": [{"id": skill.pk, "title": skill.title}] if skill else [],
    }


def play(attempt):
    questions = display_questions(attempt.questions)
    return {
        "id": attempt.pk, "subject": attempt.subject_id, "title": attempt.title, "mode": attempt.mode,
        "purpose": attempt.purpose, "form": attempt.form,
        "topicId": attempt.topic_id, "deadline": attempt.deadline,
        "questions": [public(q) for q in questions], "answers": attempt.answers,
        "feedback": {str(q["id"]): feedback(q) for q in questions
                     if attempt.mode == "quiz" and str(q["id"]) in attempt.answers},
    }


def freeze(attempt):
    return {str(q["id"]): [points(q["kind"], q["correct"], attempt.answers.get(str(q["id"]), [])),
                            max_points(q["kind"])] for q in attempt.questions}


def result(attempt):
    scores = attempt.outcome if attempt.outcome is not None else freeze(attempt)
    corrections = {}
    for correction in attempt.corrections.all():
        qid = correction.item.revision.object_id
        if qid not in corrections or corrections[qid].pk < correction.pk:
            corrections[qid] = correction
    items = []
    original = 0
    for q in display_questions(attempt.questions):
        answer = attempt.answers.get(str(q["id"]), [])
        score, maximum = scores[str(q["id"])]
        original += score
        items.append({
            **public(q), **feedback(q), "answer": answer, "maxScore": maximum,
            "score": score,
        })
        fix = corrections.get(q["id"])
        if fix:
            items[-1].update(**feedback(fix.item.revision.data), score=fix.item_score, originalScore=score)
    return {
        **({"originalScore": original} if corrections else {}),
        "id": attempt.pk, "subject": attempt.subject_id, "title": attempt.title, "mode": attempt.mode,
        "purpose": attempt.purpose, "form": attempt.form,
        "topicId": attempt.topic_id, "finishedAt": attempt.finished_at,
        "seconds": max(0, int((attempt.finished_at - attempt.started_at).total_seconds())),
        "score": sum(x["score"] for x in items), "maxScore": sum(x["maxScore"] for x in items),
        "items": items,
    }


def level(history):
    """Only first exposures in completed, current strict exams can confirm a level."""
    earned = possible = 0
    cutoff = timezone.now() - timedelta(days=120)
    for a in history:
        if a.mode != "exam" or a.finished_at < cutoff:
            continue
        for q in a.questions:
            if q["fresh"]:
                score, maximum = (a.outcome or freeze(a))[str(q["id"])]
                earned += score
                possible += maximum
        if possible >= 3 * AssessmentBlueprint.points:
            break
    if possible < 2 * AssessmentBlueprint.points:
        return None
    tiers = ((90, "C2"), (80, "C1"), (70, "B2"), (55, "B1"), (40, "A2"), (0, "A1"))
    return next(name for threshold, name in tiers if earned * 100 >= threshold * possible)


def _solve(questions, sections, forms, previous=(), prefer_new=None):
    """One binary variable per item/form, constrained jointly to preserve future options."""
    types = Counter(q.kind for q in questions)
    if any(types[k] < n * forms for k, n in AssessmentBlueprint.types.items()):
        return []
    # Z3's global default context is not thread-safe. Each call is short and bounded.
    with _SOLVER_LOCK:
        import z3
        solver = z3.Solver()
        solver.set(timeout=3000, random_seed=RNG.randrange(1, 100000))
        questions = list(questions)
        RNG.shuffle(questions)
        families = defaultdict(list)
        texts = defaultdict(list)
        first = {}
        for form in range(forms):
            groups = defaultdict(list)
            contexts = defaultdict(list)
            for q in questions:
                choice = z3.Bool(f"q_{q.pk}_{form}")
                if form == 0:
                    first[q] = choice
                groups[q.kind].append(choice)
                groups[q.difficulty].append(choice)
                groups[("section", q.topic.section)].append(choice)
                families[q.family].append(choice)
                texts[(" ".join(q.text.casefold().split()), q.context.strip().casefold())].append(choice)
                if q.kind == "context":
                    contexts[q.context.strip().casefold()].append(choice)
            for tag, count in {**AssessmentBlueprint.types, **AssessmentBlueprint.difficulty}.items():
                if len(groups[tag]) < count:
                    return []
                solver.add(z3.PbEq([(v, 1) for v in groups[tag]], count))
            for section in sections:
                solver.add(z3.Or(groups[("section", section)]))
            for group in contexts.values():
                if len(group) != 5:
                    solver.add(z3.Not(z3.Or(group)))
                else:
                    solver.add(*(v == group[0] for v in group[1:]))
        for duplicates in (*families.values(), *texts.values()):
            if len(duplicates) > 1:
                solver.add(z3.AtMost(*duplicates, 1))
        for seen in previous:
            solver.add(z3.Or([x for q, x in first.items() if q.family not in seen]))
        if solver.check() != z3.sat:
            return []
        solution = solver.model()
        if prefer_new:
            candidates = [(x, 1) for q, x in first.items() if q.family in prefer_new]
            low, high = 0, min(40, len(candidates))
            while low < high:
                mid = (low + high + 1) // 2
                solver.push()
                solver.add(z3.PbGe(candidates, mid))
                if solver.check() == z3.sat:
                    low, solution = mid, solver.model()
                else:
                    high = mid - 1
                solver.pop()
        return [q for q, x in first.items() if z3.is_true(solution.eval(x))]


def exam_pool(scope):
    return list(Question.objects.filter(published=True, topic__in=scope.topics(), mode="exam")
                .select_related("topic").order_by("id"))


def ready(scope, pool):
    if len(pool) < 160:
        return False
    sections = set(scope.topics().values_list("section", flat=True))
    signature = [(q.pk, q.version, q.kind, q.context, q.difficulty, q.family, q.topic.section) for q in pool]
    key = "ready_" + hashlib.sha256(repr((sorted(sections), signature)).encode()).hexdigest()
    return cache.get_or_set(key, lambda: bool(_solve(pool, sections, 4)), timeout=300)


def exam_questions(scope, now):
    past = list(scope.attempts().filter(mode="exam"))
    if past and past[0].started_at + timedelta(days=7) > now:
        return [], "cooldown"
    pool = exam_pool(scope)
    if not ready(scope, pool):
        return [], "empty"
    sections = set(scope.topics().values_list("section", flat=True))
    last_seen = {}
    context_seen = {}
    previous = []
    for a in past:
        previous.append({q["family"] for q in a.questions})
        for q in a.questions:
            last_seen.setdefault(q["family"], a.started_at)
            if q["kind"] == "context":
                context_seen.setdefault(q["context"].strip().casefold(), a.started_at)

    def exposure(q):
        return last_seen.get(q.family) or context_seen.get(q.context.strip().casefold())

    unseen = [q for q in pool if not exposure(q)]
    selected = _solve(unseen, sections, max(1, 4 - len(past)))
    if not selected and len(past) >= 4:
        eligible = [q for q in pool if not exposure(q) or exposure(q) <= now - timedelta(days=28)]
        selected = _solve(eligible, sections, 1, previous, {q.family for q in unseen})
    if not selected:
        return [], "cooldown"
    selected.sort(key=lambda q: list(AssessmentBlueprint.types).index(q.kind))
    return [snapshot(q, not exposure(q)) for q in selected], None


def practice_questions(topic, mode, number=1):
    from .forms import definitions
    definition = definitions([topic]).get((topic.pk, mode, number))
    return [snapshot(q, True, mode == "quiz") for q in definition.questions] if definition else []
