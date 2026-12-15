from collections import Counter
from types import SimpleNamespace

from django.test import SimpleTestCase, TestCase

from .access import HISTORY, CourseAccess
from .history import select, valid
from .models import BetaAccess, CurriculumVersion, Founder, StudyImage, Subject, Topic


class ThematicTests(SimpleTestCase):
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
