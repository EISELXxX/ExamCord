"""Private learning preferences and low-stakes placement."""
import secrets
from collections import defaultdict

from django.utils import timezone
from rest_framework import serializers as s

from .access import CourseAccess, TRACK_SUBJECTS, subjects_for
from .models import Question, StudySettings
from .views import Problem, post, state_for


class Survey(s.Serializer):
    track = s.ChoiceField(choices=list(TRACK_SUBJECTS))
    grade = s.ChoiceField(choices=['9', '10', '11', '12', 'graduate'])
    language = s.ChoiceField(choices=['ru', 'kk'])
    year = s.IntegerField(min_value=2026, max_value=2050)
    bio = s.CharField(max_length=240, allow_blank=True)
    university = s.CharField(max_length=120, allow_blank=True)
    major = s.CharField(max_length=120, allow_blank=True)
    funding = s.ChoiceField(choices=['grant', 'paid', 'unknown'])
    last = s.IntegerField(min_value=0, max_value=140, allow_null=True)
    minimum = s.IntegerField(min_value=0, max_value=140)
    target = s.IntegerField(min_value=21, max_value=140)
    date = s.DateField(allow_null=True)
    favorite = s.CharField(allow_blank=True)
    ratings = s.ListField(child=s.IntegerField(min_value=1, max_value=5), min_length=5, max_length=5)
    formats = s.ListField(child=s.ChoiceField(choices=['read','visual','practice','cards','test','timer']), max_length=6)
    challenges = s.CharField(max_length=240, allow_blank=True)
    minutes = s.IntegerField(min_value=5, max_value=480)
    days = s.ListField(child=s.IntegerField(min_value=0, max_value=6), min_length=1, max_length=7)
    time = s.ChoiceField(choices=['morning','day','evening','any'])


@post(course=False)
def survey(request, data):
    scope = CourseAccess.for_user(request.user)
    row, _ = StudySettings.objects.get_or_create(user=request.user)
    if data.get('skip') is True:
        if not row.intake:
            row.intake = {'skipped': True}
    else:
        form = Survey(data=data)
        form.is_valid(raise_exception=True)
        a = form.data
        if (scope.track and a['track'] != scope.track or a['minimum'] > a['target']
                or a['favorite'] and a['favorite'] not in subjects_for(a['track'])
                or a['date'] and int(a['date'][:4]) != a['year']):
            raise Problem()
        if data.get('sync') is True:
            from .planner import planner, valid
            current = planner(request.user, scope) if scope.track else None
            plan = data.get('plan')
            if not current or not isinstance(plan, dict) or current['version'] != data.get('version'):
                raise Problem('conflict', 409)
            if (not valid(plan, current['rows']) or plan['target'] != a['target']
                    or plan['date'] != (a['date'] or '')):
                raise Problem()
            row.plan = {k: plan[k] for k in ('target','scores','locked','manual','date')}
            row.plan.update(track=scope.track, version=current['version']+1)
        row.intake = dict(a)
    row.save(update_fields=['intake','plan'])
    request.user.refresh_from_db()
    return state_for(request)


def review_for(scope, prior):
    available = pool(scope).in_bulk([pk for pk, _ in prior['items']])
    errors = []
    for i, (pk, version) in enumerate(prior['items']):
        q = available.get(pk)
        if not q or q.version != version:
            continue
        choice = prior['answers'][str(i)]
        if choice not in q.correct:
            options = {o['id']: o['text'] for o in q.options}
            errors.append(dict(text=q.text, chosen=options[choice],
                               correct=options[q.correct[0]], explanation=q.explanation))
    return errors


def pool(scope):
    return Question.objects.filter(topic__in=scope.topics(), published=True,
                                   mode='quiz', kind='single', context='').select_related('topic')


@post
def placement(request, data):
    scope = request.course
    if data.get('subject') != scope.subject:
        raise Problem('forbidden', 403)
    row, _ = StudySettings.objects.get_or_create(user=request.user)
    entry = row.placements.setdefault(scope.subject, {})
    run = entry.get('run')
    action = data.get('action')
    if action == 'review':
        prior = entry.get('completed')
        if not prior:
            return {'review': []}
        return {'review': review_for(scope, prior)}
    if action == 'start':
        grouped = defaultdict(list)
        for q in pool(scope).order_by('?'):
            grouped[q.topic_id].append(q)
        topics = list(grouped)
        previous = {r['topic'] for r in entry.get('result', {}).get('rows', [])}
        topics.sort(key=lambda i: i in previous)
        items, used = [], set()
        for i in topics:
            pair = []
            for q in sorted(grouped[i], key=lambda x: x.difficulty):
                if q.family not in used:
                    pair.append([q.pk, q.version])
                    used.add(q.family)
                if len(pair) == 2:
                    items.extend(pair)
                    break
            if len(items) >= 12:
                break
        if not items:
            raise Problem('empty', 404)
        run = entry['run'] = dict(token=secrets.token_hex(16), items=items, answers={})
    elif not run or data.get('token') != run['token']:
        raise Problem('conflict', 409)
    available = pool(scope).in_bulk([pk for pk, _ in run['items']])
    if any(pk not in available or available[pk].version != v for pk, v in run['items']):
        raise Problem('conflict', 409)
    questions = [available[pk] for pk, _ in run['items']]
    answers = run['answers']
    if action == 'answer':
        i = data.get('index')
        if type(i) is not int or not 0 <= i < len(questions) or data.get('choice') not in [
                o['id'] for o in questions[i].options]:
            raise Problem()
        answers[str(i)] = data['choice']
    elif action == 'finish':
        if len(answers) != len(questions):
            raise Problem()
        rows, review = {}, []
        for i, q in enumerate(questions):
            r = rows.setdefault(q.topic_id, dict(topic=q.topic_id, correct=0, total=0))
            r['total'] += 1
            if answers[str(i)] in q.correct:
                r['correct'] += 1
            else:
                options = {o['id']: o['text'] for o in q.options}
                review.append(dict(text=q.text, chosen=options[answers[str(i)]],
                                   correct=options[q.correct[0]], explanation=q.explanation))
        entry['result'] = dict(rows=sorted(rows.values(), key=lambda r:r['correct']),
                               at=timezone.now().isoformat())
        entry['completed'] = run
        del entry['run']
        row.save(update_fields=['placements'])
        request.user.refresh_from_db()
        return dict(state=state_for(request), review=review)
    elif action not in ('start', 'resume'):
        raise Problem()
    row.save(update_fields=['placements'])
    return dict(token=run['token'], answers=answers, questions=[
        dict(text=q.text, title=q.topic.title, options=q.options) for q in questions])
