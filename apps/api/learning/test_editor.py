import json
from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from threading import Barrier
from unittest import skipUnless

from django.contrib.auth.models import User
from django.core.management import call_command
from django.db import connection, connections
from django.test import Client, TestCase, TransactionTestCase

from . import models as m, publication as pub
from .test_publication import ReleaseFixture


class EditorFlowTests(TestCase):
    root = "/admin/learning/contentdraft/"

    def setUp(self):
        email = "author@example.test"
        self.editor = User.objects.create_user(email, email, "private_test_137")
        call_command("appoint_editor", email=email, user_id=self.editor.pk, apply=True, stdout=StringIO())
        self.client.force_login(self.editor)
        self.topic = m.Topic.objects.get(code="logic")
        self.desk = self.root + f"?topic={self.topic.pk}"
        self.form = self.root + f"write/{self.topic.pk}/topic/{self.topic.pk}/"

    def test_editor_draft_review_publish_and_old_form(self):
        response = self.client.get(self.form)
        self.assertContains(response, "Сохранить черновик")
        payload = {"title": "Тема", "section": "Тест", "description": "", "position": "5", "body": "Новый урок",
                   "published": "on", "own": "on", "ticket": response.context["form"]["ticket"].value()}
        self.assertEqual(self.client.post(self.form, payload).status_code, 302)
        self.assertEqual(self.client.post(self.form, payload | {"body": "stale"}).status_code, 409)
        draft = m.ContentDraft.objects.get()
        self.assertEqual(draft.payload["body"], "Новый урок")
        review = self.root + f"review/{draft.pk}/"
        response = self.client.get(review)
        self.assertContains(response, "Новый урок")
        decision = {"ticket": response.context["ticket"], "action": "approve"}
        self.assertEqual(self.client.post(review, decision).status_code, 302)
        self.assertEqual(self.client.post(review, decision).status_code, 409)
        self.assertFalse(m.Topic.objects.get(pk=self.topic.pk).published)
        response = self.client.get(self.desk)
        self.assertContains(response, "Опубликовать комплект")
        publish = self.root + f"publish/{self.topic.pk}/"
        self.assertEqual(self.client.get(publish).status_code, 405)
        self.assertEqual(self.client.post(publish, {"ticket": response.context["ticket"]}).status_code, 302)
        self.assertEqual(m.Topic.objects.get(pk=self.topic.pk).body, "Новый урок")
        self.assertEqual(m.Publication.objects.get().author_id, self.editor.pk)
        self.assertContains(self.client.get(self.root + f"edit/{draft.pk}/"), "Новый урок")
        for path in ("publication", "contentrevision"):
            url = f"/admin/learning/{path}/"
            self.assertEqual(self.client.get(url).status_code, 200)
            self.assertEqual(self.client.get(url + "add/").status_code, 403)
        self.assertEqual(self.client.get("/admin/learning/resultcorrection/").status_code, 200)
        self.assertEqual(self.client.get("/admin/auth/user/").status_code, 403)
        for kind in ("flashcard", "question"):
            self.assertContains(self.client.get(self.root + f"write/{self.topic.pk}/{kind}/0/"), "Навык")

    def test_beta_csrf_and_tampered_ticket_cannot_write(self):
        account, _ = m.BetaAccess.issue("Tester", "infomat")
        other = Client()
        other.force_login(account.user)
        self.assertEqual(other.get(self.form).status_code, 302)
        locked = Client(enforce_csrf_checks=True)
        locked.force_login(self.editor)
        self.assertEqual(locked.post(self.form, {}).status_code, 403)
        self.assertEqual(self.client.post(self.form, {"ticket": "wrong"}).status_code, 409)
        self.assertFalse(m.ContentDraft.objects.exists())

    def test_form_bundle_student_attempt_and_key_amendment(self):
        learner = Client()
        beta, _ = m.BetaAccess.issue("Student", "infomat")
        learner.force_login(beta.user)
        learner.defaults["HTTP_X_ORBIT_SESSION"] = learner.get("/api/v1/state/").json()["user"]["session"]

        def student(path="state", **payload):
            url = f"/api/v1/{path}/"
            response = (learner.post(url, payload, content_type="application/json")
                        if payload else learner.get(url))
            self.assertEqual(response.status_code, 200)
            return response.json()

        def verify(path, **data):
            ticket = self.client.get(path).context["form"]["ticket"].value()
            saved = self.client.post(path, {"ticket": ticket, "published": "on", "own": "on", **data})
            self.assertEqual(saved.status_code, 302)
            review = self.client.get(saved.url)
            checked = self.client.post(saved.url, {"ticket": review.context["ticket"], "action": "approve"})
            self.assertEqual(checked.status_code, 302)

        def release():
            response = self.client.get(self.desk)
            self.assertTrue(response.context["ready"])
            url = self.root + f"publish/{self.topic.pk}/"
            self.assertEqual(self.client.post(url, {"ticket": response.context["ticket"]}).status_code, 302)
            pk = m.Publication.objects.latest("pk").pk
            self.assertEqual(self.client.get(f"/admin/learning/publication/{pk}/change/").status_code, 200)

        verify(self.form, title="Урок", section="Раздел", position="5", body="Текст")
        skill = self.topic.skills.first().pk
        verify(self.root + f"write/{self.topic.pk}/flashcard/0/", skill=skill, front="Q", back="A")
        question = dict(skill=skill, mode="quiz", kind="single", family="family", difficulty="A",
                        text="Вопрос", explanation="Ответ",
                        options=json.dumps([{"id": "A", "text": "1"}, {"id": "B", "text": "2"}]))
        verify(self.root + f"write/{self.topic.pk}/question/0/", **question, correct='["A"]')
        self.assertEqual(student()["topics"], [])
        release()
        topic = student()["topics"][0]
        self.assertEqual((topic["body"], len(topic["cards"]), topic["quizCount"]), ("Текст", 1, 0))
        with m._publication_writes():
            for i in range(4):
                m.Question.objects.create(topic=self.topic, skill_id=skill, text=f"Task {i}", published=True,
                                          options=json.loads(question["options"]), correct=["A"], explanation="Answer")
        play = student("attempts/start", topicId=self.topic.pk, mode="quiz")
        qid = play["questions"][0]["id"]
        self.assertNotIn("correct", play["questions"][0])
        student("attempts/answer", attemptId=play["id"], questionId=qid, answer=["B"])
        self.assertEqual(student("attempts/finish", attemptId=play["id"])["score"], 0)
        draft = m.ContentDraft.objects.get(entity_type="question")
        verify(self.root + f"edit/{draft.pk}/", **question, correct='["B"]', operation="key", reason="Опечатка")
        self.assertEqual(student()["history"][0]["score"], 0)
        release()
        result = student()["history"][0]
        self.assertEqual((result["score"], result["originalScore"]), (1, 0))
        self.assertEqual(result["items"][0]["answer"], ["B"])
        self.assertEqual(result["items"][0]["correct"], ["B"])
        self.assertEqual(student("attempts/finish", attemptId=play["id"]), result)
        self.assertEqual(m.ResultCorrection.objects.count(), 1)
        self.assertEqual(self.client.get("/admin/learning/resultcorrection/").status_code, 200)


@skipUnless(connection.vendor == "postgresql", "Проверка блокировок выполняется в PostgreSQL")
class EditorRace(ReleaseFixture, TransactionTestCase):
    def test_concurrent_save_approve_and_publish(self):
        other = User.objects.create_superuser("editor2", password="test")
        draft = self.save("topic", self.lesson)

        def race(fn):
            barrier = Barrier(2)

            def worker(actor):
                try:
                    barrier.wait(timeout=10)
                    fn(actor)
                    return "ok"
                except pub.Conflict:
                    return "conflict"
                finally:
                    connections.close_all()

            with ThreadPoolExecutor(max_workers=2) as pool:
                self.assertCountEqual(pool.map(worker, (self.actor, other)), ["ok", "conflict"])

        race(lambda actor: self.save("topic", self.lesson | {"title": actor.username}, draft, actor=actor))
        draft.refresh_from_db()
        race(lambda actor: pub.approve(draft.pk, draft.draft_revision, draft.payload_hash, actor=actor))
        draft.refresh_from_db()
        race(lambda actor: pub.publish(self.topic.pk, {draft.pk: draft.draft_revision}, actor=actor))
        self.assertEqual(m.Publication.objects.count(), 1)
        self.assertEqual(m.ContentRevision.objects.count(), 1)
