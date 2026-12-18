from collections import Counter
from types import SimpleNamespace

from django.test import SimpleTestCase, TestCase

from .access import HISTORY, CourseAccess
from .history import select, valid
from .models import BetaAccess, CurriculumVersion, Founder, StudyImage, Subject, Topic


class ThematicTests(SimpleTestCase):
    def test_reserve_combines_two_different_passage_profiles(self):
        pool = []
        for prefix in ('used', 'fresh'):
            for label, levels in [('', 'AAAAABBBCC'), ('first', 'AAABC'), ('second', 'AABBC')]:
                for level in levels:
                    pool.append(SimpleNamespace(pk=len(pool), family=prefix + str(len(pool)), difficulty=level,
                                                kind='context' if label else 'single', context=prefix + label))
        ids = [q.family for q in pool[:20]]
        self.assertEqual([q.family for q in select(pool, [ids], 0, Counter())], ids)
        rotated = select(pool, [ids], 1, Counter(ids))
        self.assertTrue(valid(rotated))
        self.assertFalse(set(ids).intersection(q.family for q in rotated))

    def test_new_questions_preserve_contexts_and_mix(self):
        pool = []
        for group, difficulty in [('first', 'AABBC'), ('second', 'AABBC'), ('', 'AAAAAAAAAAAABBBBCCCC')]:
            for level in difficulty:
                pool.append(SimpleNamespace(pk=len(pool), family=str(len(pool)), difficulty=level,
                                            kind='context' if group else 'single', context=group))
        first = select(pool, [], 0, Counter())
        self.assertTrue(valid(first))
        second = select(pool, [], 1, Counter(q.family for q in first))
        self.assertTrue(valid(second))
        self.assertFalse({q.family for q in first[:10]} & {q.family for q in second[:10]})
        self.assertFalse(select([q for q in pool if q.pk], [], 0, Counter()))


class BetaHistoryTests(TestCase):
    def test_dates_are_separate_from_lesson_forms_and_can_be_resumed(self):
        from .models import _publication_writes, CurriculumUnit, Skill, Question
        from .placement import pool
        with _publication_writes():
            topic = Topic.objects.create(subject_id=HISTORY, title='Test', code='KZH-P1', section='History', body='Text')
            CurriculumUnit.objects.create(version=CurriculumVersion.objects.get(subject_id=HISTORY),
                                          topic=topic, official_code='01', section_code='01')
            skill = Skill.objects.create(subject_id=HISTORY, topic=topic, code='first', title='Test')
            topic.published = True
            topic.save()
            for i in range(10, 0, -1):
                for key in ['KZH-DATES-02'] + (['KZH-P1-Q01'] if i <= 5 else []) + (['KZH-DATES-01'] if i < 10 else []):
                    Question.objects.create(topic=topic, skill=skill, published=True, family=f'{key}-{i:02}',
                                            text=f'{key} {i}', correct=['A'], explanation='ok',
                                            options=[dict(id=c, text=c) for c in 'ABCD'])
        beta, _ = BetaAccess.issue('Reader', 'chem_bio')
        self.client.force_login(beta.user)
        self.assertEqual(pool(CourseAccess.for_user(beta.user)).count(), 5)
        state = self.client.get('/api/v1/state/').json()
        self.assertEqual(state['historyDateForms'], [2])
        self.assertEqual(state['topics'][0]['forms']['quiz'], [5])

        def post(path, **data):
            return self.client.post('/api/v1/attempts/' + path + '/', data, content_type='application/json',
                                    HTTP_X_ORBIT_SESSION=state['user']['session'])

        self.assertEqual(post('start', mode='quiz', purpose='dates', form=1).status_code, 409)
        self.assertEqual(post('start', mode='quiz', purpose='dates', topicId=topic.pk, form=2).status_code, 400)
        active = post('start', mode='quiz', purpose='dates', form=2).json()
        self.assertEqual(active['questions'][0]['text'], 'KZH-DATES-02 1')
        self.assertNotIn('correct', active['questions'][0])
        self.assertEqual(len(active['questions']), 10)
        self.assertIsNone(active['topicId'])
        self.assertEqual(self.client.get('/api/v1/state/').json()['active']['id'], active['id'])
        answer = post('answer', attemptId=active['id'], questionId=active['questions'][0]['id'], answer=['A'])
        self.assertEqual(answer.json()['feedback']['correct'], ['A'])
        report = post('finish', attemptId=active['id']).json()
        self.assertEqual((report['purpose'], report['score'], report['maxScore']), ('dates', 1, 10))
        quiz = post('start', mode='quiz', topicId=topic.pk).json()
        self.assertEqual([q['text'] for q in quiz['questions']], [f'KZH-P1-Q01 {i}' for i in range(1, 6)])

    def setUp(self):
        subject, _ = Subject.objects.update_or_create(pk=HISTORY, defaults={'title': 'История Казахстана', 'available': True})
        CurriculumVersion.objects.create(subject=subject, code="v2", source_hash="a"*64, status="active")

    def test_grant_is_common_but_not_another_profile(self):
        for track in ('chem_bio', 'law_history', 'geo_bio'):
            beta, _ = BetaAccess.issue('Tester', track)
            self.assertEqual(CourseAccess.for_user(beta.user).subject, HISTORY)
            self.assertFalse(beta.user.subject_access.filter(subject_id='informatics').exists())
        owner, _ = Founder.issue('Owner')
        self.assertEqual(owner.beta.user.subject_access.filter(subject_id=HISTORY).count(), 1)

    def test_images_are_scoped_to_the_selected_subject(self):
        from .models import _publication_writes, CurriculumUnit, Skill, StudySettings
        with _publication_writes():
            topic = Topic.objects.create(subject_id=HISTORY, title='Test', code='ancient', section='History', body='Text')
            CurriculumUnit.objects.create(version=CurriculumVersion.objects.get(subject_id=HISTORY),
                                          topic=topic, official_code='01', section_code='01')
            Skill.objects.create(subject_id=HISTORY, topic=topic, code='first', title='Test')
            topic.published = True
            topic.save()
        image = StudyImage.objects.create(topic=topic, digest='a'*64, content=b'webp', mime='image/webp', attribution={})
        url = f'/api/v1/media/{topic.pk}/{image.digest}/'
        self.assertEqual(self.client.get(url).status_code, 404)
        beta, _ = BetaAccess.issue('Student', 'infomat')
        self.client.force_login(beta.user)
        self.assertEqual(self.client.get(url).status_code, 404)
        StudySettings.objects.update_or_create(user=beta.user, defaults={'selected_id': HISTORY})
        self.assertEqual(self.client.get(url).content, b'webp')
        beta.user.subject_access.filter(subject_id=HISTORY).update(status='revoked')
        self.assertEqual(self.client.get(url).status_code, 404)
