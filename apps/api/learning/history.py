"""History practice. Start with the author's ten forms, then rotate in the reserve."""
from collections import Counter, defaultdict

from .assessment import RNG, snapshot
from .models import Question, ThematicBank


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
    # Prefer least-seen items. Both passages must be complete and have the V2 mix.
    singles, groups = defaultdict(list), defaultdict(list)
    RNG.shuffle(pool)
    for q in sorted(pool, key=lambda item: seen[item.family]):
        if q.kind == 'single':
            singles[q.difficulty].append(q)
        elif q.kind == 'context':
            groups[q.context].append(q)
    passages = [group for group in groups.values()
                if Counter(q.difficulty for q in group) == Counter(A=2, B=2, C=1)]
    passages.sort(key=lambda group: sum(seen[q.family] for q in group))
    candidates = singles['A'][:6] + singles['B'][:2] + singles['C'][:2]
    RNG.shuffle(candidates)
    for group in passages[:2]:
        candidates.extend(sorted(group, key=lambda q: q.pk))
    return candidates if valid(candidates) else []


def questions(scope):
    bank = ThematicBank.objects.filter(curriculum__subject_id=scope.subject, curriculum__status='active').first()
    if not bank:
        return []
    past = list(scope.attempts().filter(mode='exam').values_list('questions', flat=True))
    seen = Counter(item['family'] for attempt in past for item in attempt)
    pool = list(Question.objects.filter(published=True, topic__in=scope.topics(), mode='exam')
                .select_related('skill', 'topic'))
    result = []
    for q in select(pool, bank.variants, len(past), seen):
        item = snapshot(q, not seen[q.family], False)
        item['thematic'] = True
        RNG.shuffle(item['options'])
        result.append(item)
    return result
