"""History practice. Start with the author's ten forms, then rotate in the reserve."""
from collections import Counter, defaultdict

from .assessment import RNG, snapshot
from .access import HISTORY
from .forms import AssessmentDefinition
from .models import Question, ThematicBank


def date_forms(scope, *, summary=False):
    if scope.subject != HISTORY:
        return {}
    rows = Question.objects.filter(topic__in=scope.topics(), published=True, mode='quiz',
                                   kind='single', family__startswith='KZH-DATES-')
    rows = rows.only('family') if summary else rows.select_related('topic', 'skill')
    lookup = {q.family: q for q in rows}
    result = {}
    for number in range(1, 11):
        keys = [f'KZH-DATES-{number:02}-{i:02}' for i in range(1, 11)]
        if all(k in lookup for k in keys):
            result[number] = AssessmentDefinition('dates', 'quiz', number, tuple(lookup[k] for k in keys))
    return result


def ready(scope):
    return ThematicBank.objects.filter(curriculum__subject_id=scope.subject, curriculum__status='active').exists()


def valid(questions):
    return (len(questions) == len({q.family for q in questions}) == 20
            and all(q.kind == 'single' for q in questions[:10])
            and all(q.kind == 'context' and q.context for q in questions[10:])
            and len({q.context for q in questions[10:15]}) == len({q.context for q in questions[15:]}) == 1
            and questions[10].context != questions[15].context
            and Counter(q.difficulty for q in questions) == Counter(A=10, B=6, C=4))


def select(pool, variants, attempts, seen):
    lookup = {q.family: q for q in pool}
    if attempts < len(variants):
        initial = [lookup[k] for k in variants[attempts] if k in lookup]
        if valid(initial):
            return initial
    # Keep intact passages. New forms combine 3/1/1 and 2/2/1, legacy forms used two 2/2/1.
    singles, groups = defaultdict(list), defaultdict(list)
    RNG.shuffle(pool)
    for q in sorted(pool, key=lambda item: seen[item.family]):
        if q.kind == 'single':
            singles[q.difficulty].append(q)
        elif q.kind == 'context':
            groups[q.context].append(q)
    def passages(a, b):
        return sorted((g for g in groups.values() if Counter(q.difficulty for q in g) == Counter(A=a, B=b, C=1)),
                      key=lambda g: sum(seen[q.family] for q in g))

    first, second = passages(3, 1), passages(2, 2)
    if first and second and len(singles['B']) >= 3:
        groups = first[:1] + second[:1]
        candidates = singles['A'][:5] + singles['B'][:3] + singles['C'][:2]
    else:
        groups = second[:2]
        candidates = singles['A'][:6] + singles['B'][:2] + singles['C'][:2]
    RNG.shuffle(candidates)
    for group in groups:
        candidates.extend(sorted(group, key=lambda q: q.pk))
    return candidates if valid(candidates) else []


def questions(scope):
    bank = ThematicBank.objects.filter(curriculum__subject_id=scope.subject, curriculum__status='active').first()
    if not bank:
        return []
    past = list(scope.attempts().filter(mode='exam').values_list('questions', flat=True))
    seen = Counter(item['family'] for attempt in past for item in attempt)
    mode = 'test' if bank.variants and bank.variants[0] and bank.variants[0][0].startswith('KZH-') else 'exam'
    pool = Question.objects.filter(published=True, topic__in=scope.topics(), mode=mode).select_related('skill', 'topic')
    selected = []
    if len(past) < len(bank.variants):
        ids = bank.variants[len(past)]
        selected = select(list(pool.filter(family__in=ids)), bank.variants, len(past), seen)
    if not selected:
        selected = select(list(pool), bank.variants, len(past), seen)
    result = []
    for q in selected:
        item = snapshot(q, not seen[q.family], False)
        item['thematic'] = True
        RNG.shuffle(item['options'])
        result.append(item)
    return result
