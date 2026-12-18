"""Publish a local ENTcord history bank into an existing curriculum, without replacing lessons."""
import csv
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path
from types import SimpleNamespace

from django.contrib.auth.models import Permission, User
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from learning import models as m, publication
from learning.access import HISTORY
from learning.history import valid

NAMESPACE = 'kzh-practice-2027'
TIMES = (20, 40, 45, 45, 35, 60)
QUESTION_FIELDS = ('kind', 'text', 'context', 'options', 'pairs', 'correct', 'difficulty', 'explanation')


def require(condition, message):
    if not condition:
        raise CommandError(str(message))


def read_bank(folder, topics):
    digest = hashlib.sha256()

    def read(name):
        data = (folder / name).read_bytes()
        digest.update(name.encode() + hashlib.sha256(data).digest())
        return data.decode('utf-8-sig').splitlines()

    def index(name):
        rows = {}
        for line in read(name + '.jsonl'):
            if not line.strip():
                continue
            row = json.loads(line)
            require(row['id'] not in rows, row['id'])
            rows[row['id']] = row
        return rows

    by_topic = defaultdict(list)
    cards = index('cards')
    questions = index('questions')
    sets = index('sets')
    contexts = index('contexts')
    dates = index('dates-2027')
    flagged = {row[0] for row in list(csv.reader(read('check-first.csv'), delimiter=';'))[1:]}
    require((len(topics), len(cards), len(questions), len(sets), len(contexts), len(dates)) ==
            (100, 2000, 9000, 910, 600, 100), 'Неполный комплект материалов')
    require(len({q['family'] for q in questions.values()}) == len(questions), 'Повтор семейства заданий')
    require(len({x['text'] for x in contexts.values()}) == len(contexts), 'Повтор контекста')

    def check_form(form):
        require(len(form) == 20 and valid([SimpleNamespace(**q) for q in form]), 'Неполный тест')
        require(all(len(q['options']) == 4 and q['mode'] == 'test' for q in form), 'Неверный формат теста')

    for code in topics:
        for i in range(1, 21):
            x = cards[f'{code}-F{i:03}']
            require(x['topic_code'] == code, x['id'])
            by_topic[code].append(('flashcard', x))
        for prefix, mode, count, size in [('Q', 'quiz', 6, 5), ('T', 'test', 3, 20)]:
            for i in range(1, count + 1):
                key = f'{code}-{prefix}{i:02}'
                group = sets[key]
                ids = [f'{key}-{n:02}' for n in range(1, size + 1)]
                require(group['topic_code'] == code and group['question_ids'] == ids and group['mode'] == mode, key)
                form = [questions[x] for x in ids]
                if mode == 'test':
                    check_form(form)
                for n, q in enumerate(form, 1):
                    require(q['topic_code'] == code and q['mode'] == mode and q['position'] == n
                            and q['set_id'] == key, q['id'])
                    if mode == 'quiz':
                        require(q['time_limit_sec'] == TIMES[i-1] and q['kind'] ==
                                {3: 'multiple', 4: 'matching'}.get(i, 'single'), q['id'])
                    if q['kind'] == 'context':
                        ctx = contexts[q['context_id']]
                        require(ctx['text'] == q['context'] and ctx['topic_code'] == code, q['id'])
                    else:
                        require(not q['context'] and q['context_id'] is None, q['id'])
                    by_topic[code].append(('question', q))
    for n in range(100):
        i, j = divmod(n, 10)
        key = f'KZH-DATES-{i+1:02}'
        q = dates[f'{key}-{j+1:02}']
        require(q['set_id'] == key and q['position'] == j+1 and q['nct_number'] == n+1
                and q['kind'] == 'single' and q['mode'] == 'dates' and q['topic_code'] in topics
                and len(q['options']) == 4 and not q['context'], q['id'])
        by_topic[q['topic_code']].append(('question', q))
    variants = []
    for n in range(1, 11):
        ids = sets[f'KZH-MIX-{n:02}']['question_ids']
        check_form([questions[k] for k in ids])
        variants.append(ids)
    require(len({q for form in variants for q in form}) == 200, 'Варианты пробника пересекаются')
    return by_topic, variants, digest.hexdigest(), flagged


def lesson_skills(topic):
    # Older and newer chapters can use different skill code prefixes even within a lesson.
    headings = [line[3:].strip() for line in topic.body.splitlines() if line.startswith('## ')]
    skills = {s.title: s for s in topic.skills.all()}
    require(len(headings) == len(skills) and set(headings) == set(skills), topic.code)
    return {f'{topic.code}-S{i:02}': skills[title] for i, title in enumerate(headings, 1)}


def choose_skill(row, skills):
    code = row['topic_code']
    sections = row['section_ids']
    if not sections:
        require(row.get('mode') == 'dates', row['id'])
        sections = [f'{code}-S{i:02}' for i in range(1, len(skills) + 1)]
    require(all(re.fullmatch(re.escape(code) + r'-S\d\d', s) for s in sections), row['id'])
    candidates = [skills[s] for s in sections]
    words = {w[:5] for w in re.findall(r'\w{4,}', (row.get('text', '') + ' ' + row.get('evidence', '')).lower())}
    return max(candidates, key=lambda s: sum(w[:5] in words for w in s.title.lower().split())).pk


def payload(kind, row, skills):
    if kind == 'question':
        # The authored slot is stable. Exams reference the same live test questions by family.
        values = {k: row[k] for k in QUESTION_FIELDS}
        values.update(mode='quiz' if row['mode'] == 'dates' else row['mode'], family=row['id'])
    else:
        front, back = row['front'], row['back']
        word, sep, rest = back.partition('. ')
        if sep and rest.startswith(word + ' — '):
            back = rest
        values = dict(front=front, back=back)
    return dict(values, skill=choose_skill(row, skills), published=True)


class Command(BaseCommand):
    help = 'Проверить или загрузить банк практики к ста опубликованным конспектам истории Казахстана.'

    def add_arguments(self, parser):
        parser.add_argument('folder', type=Path)
        parser.add_argument('--apply', action='store_true')

    @transaction.atomic
    def handle(self, folder, apply, **kwargs):
        subject = m.Subject.objects.select_for_update().get(pk=HISTORY)
        curriculum = subject.curricula.get(status='active')
        topics = {t.code: t for t in m.Topic.objects.filter(
            subject=subject, units__version=curriculum, published=True).prefetch_related('skills')}
        try:
            rows, variants, digest, flagged = read_bank(folder, topics)
        except (KeyError, TypeError, ValueError, OSError) as e:
            raise CommandError(f'Ошибка чтения банка: {e}') from e
        current = m.ThematicBank.objects.filter(curriculum=curriculum).first()
        if current:
            require(current.archive_digest == digest, 'У программы уже есть другой банк. Нужна редактура.')
            self.stdout.write('Этот выпуск уже загружен.')
            return
        require(not m.Question.objects.filter(topic__in=topics.values()).exists() and
                not m.Flashcard.objects.filter(topic__in=topics.values()).exists() and
                not m.ContentDraft.objects.filter(topic__in=topics.values(), status__in=publication.PENDING).exists(),
                'Обнаружена практика или незавершённая редактура. Ничего не заменено.')
        for code, entries in rows.items():
            skills = lesson_skills(topics[code])
            try:
                for kind, row in entries:
                    values = payload(kind, row, skills)
                    instance = publication.MODELS[kind](topic=topics[code], skill_id=values.pop('skill'), **values)
                    instance.full_clean(exclude=['topic', 'skill'])
            except KeyError as exc:
                raise CommandError(f'Не найден раздел {exc} в {code}') from exc
        self.stdout.write(f'Проверено {len(rows)} тем · {sum(map(len, rows.values()))} записей · {digest}')
        if not apply:
            return
        actor = User.objects.create_user('entcord-kzh-bank-' + digest[:12], password=None, is_staff=True)
        actor.user_permissions.set(Permission.objects.filter(content_type__app_label='learning', codename__in=[
            f'{op}_{kind}' for kind in publication.MODELS for op in ('add', 'change')]))
        for index, (code, entries) in enumerate(rows.items(), 1):
            topic = topics[code]
            skills = lesson_skills(topic)
            pending = {}
            for kind, row in entries:
                ref = dict(reference='ENTcord · Практика по истории · ' + row['id'], sha256=digest, rights='own',
                           human_reviewed=False, sections=row['section_ids'], evidence=row.get('evidence', ''),
                           family=row.get('family'), tags=row['tags'], source=row.get('reference'),
                           check_facts=sorted(flagged.intersection(row.get('fact_refs', []))))
                draft = publication.save_draft(
                    actor=actor, topic_id=topic.pk, namespace=NAMESPACE, entity_type=kind,
                    external_id=row['id'], payload=payload(kind, row, skills), source_refs=[ref],
                    expected=0, base_version=0)
                ready = publication.approve(draft.pk, draft.draft_revision, draft.payload_hash, actor=actor)
                pending[ready.pk] = ready.draft_revision
            publication.publish(topic.pk, pending, actor=actor)
            self.stdout.write(f'{index}/100 · {code} · {len(entries)}')
            self.stdout.flush()
        m.ThematicBank.objects.create(curriculum=curriculum, variants=variants, archive_digest=digest)
        actor.user_permissions.clear()
        actor.is_staff = actor.is_active = False
        actor.save(update_fields=['is_staff', 'is_active'])
        self.stdout.write('Опубликовано 2 000 карточек, 9 000 заданий, 100 дат и 10 пробников.')
