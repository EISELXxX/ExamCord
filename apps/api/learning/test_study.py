"""Real connections, same user and session, independent requests."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest import skipUnless

from django.db import connection, connections
from django.test import Client, TransactionTestCase
from django.utils import timezone

from . import models as m
from .views import session_tag


@skipUnless(connection.vendor == "postgresql", "Requires PostgreSQL row locks")
class StudyRace(TransactionTestCase):
    def test_finish_expiry_answer_and_shared_daily_budget(self):
        subject, _ = m.Subject.objects.update_or_create(pk="informatics", defaults={"available": True, "title": "IT"})
        if not subject.curricula.filter(status="active").exists():
            subject.curricula.create(code="race", source_hash="a"*64, status="active")
        user = m.BetaAccess.issue("Race", "infomat")[0].user
        self.client.force_login(user)
        tag = session_tag(self.client.session.session_key)

        def race(*tasks):
            barrier = Barrier(len(tasks))

            def worker(task):
                client = Client()
                client.cookies = self.client.cookies.copy()
                path, data = task
                try:
                    barrier.wait(timeout=10)
                    if not data:
                        return client.get("/api/v1/state/")
                    return client.post("/api/v1/" + path + "/", data, content_type="application/json",
                                       HTTP_X_ORBIT_SESSION=tag)
                finally:
                    connections.close_all()

            with ThreadPoolExecutor(len(tasks)) as pool:
                return list(pool.map(worker, tasks))

        for delta in (60, -1):
            attempt = m.Attempt.objects.create(user=user, subject=subject, mode="exam", purpose="exam",
                title="Race", deadline=timezone.now()+timedelta(seconds=delta), questions=[{
                    "id": 1, "text": "A?", "context": "", "kind": "single", "correct": ["A"],
                    "explanation": "A", "fresh": True, "pairs": [], "options": [{"id": "A", "text": "A"}],
                }])
            reply, result, state = race(
                ("attempts/answer", dict(attemptId=attempt.pk, questionId=1, answer=["A"])),
                ("attempts/finish", dict(attemptId=attempt.pk)), ("state", None))
            self.assertIn(reply.status_code, [200, 409])
            self.assertEqual(state.status_code, 200)
            if delta < 0:
                self.assertEqual(reply.status_code, 409)
            attempt.refresh_from_db()
            self.assertEqual(result.json()["score"], int(reply.status_code == 200))
            self.assertEqual(attempt.outcome["1"][0], result.json()["score"])
            self.assertEqual(attempt.answers, {"1": ["A"]} if reply.status_code == 200 else {})

        with m._publication_writes():
            topic = m.Topic.objects.create(subject=subject, title="Race", code="race", section="IT",
                                           published=False, body="T")
            subject.curricula.get(status="active").units.create(topic=topic, official_code="99", section_code="99")
            skill = topic.skills.create(subject=subject, code="race", title="Race")
            topic.published = True
            topic.save()
            cards = [m.Flashcard.objects.create(topic=topic, skill=skill, front=str(i), back="A", published=True)
                     for i in range(2)]
        m.TopicState.objects.create(user=user, topic=topic, read=True)
        m.StudySettings.objects.create(user=user, daily_limit=1)
        replies = race(*[("review", dict(cardId=c.pk, eventId=str(c.pk), rating=3)) for c in cards])
        self.assertEqual(sorted(r.status_code for r in replies), [200, 409])
        self.assertEqual(user.schedule_set.count(), 1)
