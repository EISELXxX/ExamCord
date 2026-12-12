from datetime import timedelta

from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from .models import Attempt, ContentRevision, Flashcard, Question, Review, Topic
from .assessment import points, level


class EndpointTests(TestCase):
    def get(self):
        return self.client.get("/api/v1/state/").json()

    def post(self, route, expected=200, **payload):
        r = self.client.post(f"/api/v1/{route}/", payload, content_type="application/json")
        self.assertEqual(r.status_code, expected, r.content[:200])
        return r.json()

    def register(self, email="tester@example.test"):
        return self.post("auth/register", name="Тестер", email=email, password="X4!trial_password")

    def setUp(self):
        self.topic = Topic.objects.create(title="Fixture", section="Testing", body="T", published=True)

    def question(self, **changes):
        data = dict(topic=self.topic, text="Fixture", options=[{"id": s, "text": s} for s in "ABCD"],
                    correct=["A"], explanation="Test explanation", published=True)
        return Question.objects.create(**(data | changes))

    def test_empty_install_and_csrf(self):
        self.topic.delete()
        c = Client(enforce_csrf_checks=True)
        response = c.get("/api/v1/state/")
        self.assertIn("csrftoken", response.cookies)
        self.assertEqual(response.json()["topics"], [])
        self.assertFalse(response.json()["examReady"])
        self.assertEqual(c.post("/api/v1/auth/register/", {}).status_code, 403)
        self.post("attempts/start", 401, mode="exam")
        self.register()
        self.post("attempts/start", 409, mode="exam")

    @override_settings(LOCAL_OWNER=True)
    def test_owner_local_only(self):
        self.client = Client(HTTP_HOST="localhost:8024")
        self.assertTrue(self.register()["user"]["staff"])
        self.assertEqual(self.client.get("/admin/").status_code, 200)
        self.assertFalse(User.objects.get().is_superuser)
        self.assertEqual(self.post("auth/logout")["user"], None)
        self.assertFalse(self.register("other@example.test")["user"]["staff"])
        self.assertEqual(self.client.get("/admin/").status_code, 302)
        self.post("auth/logout")
        self.post("auth/login", 401, email="tester@example.test", password="wrong")
        self.post("auth/login", email="tester@example.test", password="X4!trial_password")
        self.assertEqual(self.post("profile", name="Имя")["user"]["name"], "Имя")

    def test_non_owner_and_drafts(self):
        draft = Topic.objects.create(title="Hidden", section="Testing", body="hidden")
        self.question(topic=draft)
        self.question(published=False)
        self.assertEqual(self.get()["topics"], [])
        self.assertFalse(self.register()["user"]["staff"])
        self.assertEqual(len(self.get()["topics"]), 1)
        self.assertEqual(self.get()["topics"][0]["quizCount"], 0)
        self.post("read", 404, topicId=draft.pk)
        self.post("attempts/start", 409, topicId=self.topic.pk, mode="test")

    @override_settings(LOCAL_OWNER=True)
    def test_beta_is_separate_from_editor(self):
        from .models import BetaAccess
        self.client = Client(HTTP_HOST="127.0.0.1:8024")
        beta, token = BetaAccess.issue("Tester", "law_history")
        self.assertFalse(beta.user.has_usable_password())
        self.assertNotIn(token, beta.digest)
        self.post("auth/beta", 401, code="invalid")
        self.post("auth/beta", 401, code=beta.user.pk)
        self.post("auth/login", 401, email=beta.user.username, password=token)
        u = self.post("auth/beta", code="  "+token.lower().replace("-", " ")+" ")["user"]
        self.assertEqual((u["name"], u["track"], u["beta"], u["staff"]), ("Tester", "law_history", True, False))
        self.assertNotIn("digest", u)
        self.assertEqual(self.client.get("/admin/").status_code, 302)
        updated = self.post("profile", name="New", track="infomat", email="a@example.org", staff=True)["user"]
        self.assertEqual((updated["name"], updated["track"], updated["email"], updated["staff"]), ("New", "law_history", "", False))
        self.post("auth/logout")
        owner = self.register()["user"]
        self.assertTrue(owner["staff"])
        self.assertFalse(owner["beta"])
        self.assertEqual(owner["track"], "infomat")

    def test_beta_rotation_isolation_and_disable(self):
        from .models import BetaAccess
        a, first = BetaAccess.issue("A", "infomat")
        b, second = BetaAccess.issue("B", "infomat")
        self.assertNotEqual(first, second)
        self.assertEqual(self.post("auth/beta", code=first)["user"]["track"], "infomat")
        self.post("bookmark", topicId=self.topic.pk)
        replacement = a.rotate()
        self.assertIsNone(self.get()["user"])
        self.post("auth/beta", 401, code=first)
        self.assertEqual(self.post("auth/beta", code=second)["saved"], [])
        self.post("auth/logout")
        self.assertEqual(self.post("auth/beta", code=replacement)["saved"], [self.topic.pk])
        self.post("auth/logout")
        b.user.is_active = False
        b.user.save()
        self.post("auth/beta", 401, code=second)
        a.user.is_staff = True
        a.user.save()
        self.post("auth/beta", 401, code=replacement)

    @override_settings(LOCAL_OWNER=True)
    def test_browser_registration_csrf_owner_and_signed_in_admin(self):
        c = Client(enforce_csrf_checks=True, HTTP_HOST="127.0.0.1:8024")
        token = c.get("/api/v1/state/").cookies["csrftoken"].value
        registration = c.post("/api/v1/auth/register/", {
            "email": "editor@example.test", "name": "Editor", "password": "Synthetic_code_4672",
        }, content_type="application/json", HTTP_X_CSRFTOKEN=token, HTTP_ORIGIN="http://127.0.0.1:8024")
        self.assertEqual(registration.status_code, 200)
        self.assertTrue(registration.json()["user"]["staff"])
        self.assertEqual(c.get("/admin/learning/topic/add/").status_code, 200)
        self.assertEqual(c.get("/admin/auth/user/").status_code, 403)

    def test_track_hides_existing_progress_and_denies_direct_actions(self):
        from .models import BetaAccess
        access, token = BetaAccess.issue("Test", "infomat")
        card = Flashcard.objects.create(topic=self.topic, front="Private", back="A", published=True)
        q = self.question()
        self.post("auth/beta", code=token)
        self.post("read", topicId=self.topic.pk)
        self.post("bookmark", topicId=self.topic.pk)
        prev = self.post("attempts/start", topicId=self.topic.pk, mode="quiz")
        self.post("attempts/finish", attemptId=prev["id"])
        current = self.post("attempts/start", topicId=self.topic.pk, mode="quiz")
        for track in ("law_history", "chem_bio", "geo_bio"):
            access.track = track
            access.save()
            state = self.get()
            self.assertEqual(state["user"]["track"], track)
            for field in ("topics", "history", "due", "reviewed", "read", "saved"):
                self.assertEqual(state[field], [])
            self.assertIsNone(state["level"])
            self.assertIsNone(state["active"])
            self.assertFalse(state["examReady"])
            self.post("read", 403, topicId=self.topic.pk)
            self.post("bookmark", 403, topicId=self.topic.pk)
            self.post("review", 403, cardId=card.pk, eventId="x", rating=3)
            self.post("attempts/start", 403, mode="exam", track="infomat")
            self.post("attempts/start", 403, mode="quiz", topicId=self.topic.pk)
            self.post("attempts/answer", 403, attemptId=current["id"], questionId=q.pk, answer=["A"])
            self.post("attempts/finish", 403, attemptId=prev["id"])
        access.track = "infomat"
        access.save()
        self.assertEqual(self.get()["active"]["id"], current["id"])
        self.assertEqual(self.get()["saved"], [self.topic.pk])
        self.assertEqual(self.post("auth/logout")["topics"], [])

    def test_review_idempotency_read_bookmark(self):
        c = Flashcard.objects.create(topic=self.topic, front="Q", back="A", published=True)
        self.assertEqual(self.register()["due"], [c.pk])
        self.assertEqual(self.post("bookmark", topicId=self.topic.pk)["saved"], [self.topic.pk])
        self.assertEqual(self.post("read", topicId=self.topic.pk)["read"], [self.topic.pk])
        for _ in range(2):
            self.assertEqual(self.post("review", cardId=c.id, rating=3, eventId="id-1")["reviewed"], [c.pk])
        self.assertEqual(Review.objects.count(), 1)
        self.post("review", 409, cardId=c.id, rating=2, eventId="id-1")
        self.assertEqual(self.post("bookmark", topicId=self.topic.pk)["saved"], [])

    def test_offline_review_cannot_cross_accounts(self):
        c = Flashcard.objects.create(topic=self.topic, front="Q", back="A", published=True)
        owner_id = self.register()["user"]["id"]
        self.post("auth/logout")
        self.register("student@example.test")
        error = self.post("review", 403, cardId=c.pk, rating=3, eventId="id-1", ownerId=owner_id)
        self.assertEqual(error, {"error": "auth"})
        self.assertFalse(Review.objects.exists())

    def test_quiz_feedback_no_answer_leak_and_snapshot(self):
        q = self.question()
        self.register()
        start = self.post("attempts/start", topicId=self.topic.pk, mode="quiz")
        a = start["id"]
        self.assertNotIn("correct", start["questions"][0])
        self.assertEqual(self.get()["active"]["id"], a)
        q.correct = ["B"]
        q.save()
        data = {"attemptId": a, "questionId": q.pk}
        self.post("attempts/answer", 400, **data, answer=["?"])
        feedback = self.post("attempts/answer", **data, answer=["A"])["feedback"]
        self.assertEqual(feedback, self.get()["active"]["feedback"][str(q.pk)])
        self.assertEqual(feedback["correct"], ["A"])
        self.post("attempts/answer", 409, **data, answer=["B"])
        result = self.post("attempts/finish", attemptId=a)
        self.assertEqual(result["score"], 1)
        self.assertEqual(result, self.post("attempts/finish", attemptId=a))
        self.assertEqual(self.get()["history"], [result])
        self.post("auth/logout")
        self.assertEqual(self.register("new@example.test")["history"], [])
        self.post("attempts/finish", 404, attemptId=a)

    def test_matching_and_expired_attempt(self):
        q = self.question(kind="matching", mode="test", pairs=["Q1", "Q2"], correct=["A", "D"])
        self.register()
        a = self.post("attempts/start", mode="test", topicId=self.topic.pk)["id"]
        d = {"attemptId": a, "questionId": q.pk}
        for answer in [["", "D"], [], ["A", ""]]:
            self.assertEqual(self.post("attempts/answer", **d, answer=answer), {"saved": True})
        Attempt.objects.filter(pk=a).update(deadline=timezone.now() - timedelta(seconds=1))
        self.post("attempts/answer", 409, **d, answer=["A", "D"])
        self.assertEqual(self.get()["history"][0]["score"], 1)

    def test_exam_ready_requires_four_disjoint_forms(self):
        self.register()
        for form in range(4):
            for n in range(40):
                opts = dict(mode="exam", difficulty="A" if n < 20 else ("B" if n < 32 else "C"))
                if n >= 35:
                    opts.update(kind="multiple")
                elif n >= 30:
                    opts.update(kind="matching", pairs=["L", "R"], correct=["A", "B"])
                elif n >= 25:
                    opts.update(kind="context", context=f"Section {form}")
                self.question(**opts, text=f"Item {form}-{n}")
        self.assertTrue(self.get()["examReady"])
        exposed = set()
        for i in range(4):
            play = self.post("attempts/start", mode="exam")
            ids = {q["id"] for q in play["questions"]}
            self.assertEqual(len(ids), 40)
            self.assertFalse(ids & exposed)
            exposed.update(ids)
            if i == 0:
                for question in play["questions"]:
                    values = ["A", "B"] if question["kind"] == "matching" else ["A"]
                    self.post("attempts/answer", attemptId=play["id"], questionId=question["id"], answer=values)
            result = self.post("attempts/finish", attemptId=play["id"])
            self.assertEqual(result["maxScore"], 50)
            self.assertEqual(result["score"], 50 if i == 0 else 0)
            self.post("attempts/start", 409, mode="exam")
            for a in Attempt.objects.all():
                a.started_at -= timedelta(days=7)
                a.finished_at -= timedelta(days=7)
                a.save()
        self.assertEqual(len(exposed), 160)
        self.assertEqual(self.get()["level"], "A1")
        Question.objects.filter(kind="context").update(context="same")
        self.assertFalse(self.get()["examReady"])

    def test_partial_points(self):
        for correct, answer, score in [
            ("A", "A", 2), ("A", "AB", 1), ("AB", "B", 1), ("AB", "AC", 1),
            ("AB", "ADC", 0), ("ABC", "AB", 1), ("ABC", "ABCD", 1),
            ("ABC", "A", 0), ("ABC", "ABC", 2), ("ABC", "", 0),
        ]:
            self.assertEqual(points("multiple", list(correct), list(answer)), score)
        self.assertEqual(points("matching", ["A", "B"], ["B", "A"]), 0)
        self.assertEqual(points("matching", ["B", "A"], ["B", "C"]), 1)

    def test_invalid_options(self):
        with self.assertRaises(ValidationError):
            self.question(correct=["E"])

    @override_settings(LOCAL_OWNER=True)
    def test_admin_editor_publishes_and_detects_stale_forms(self):
        self.client = Client(HTTP_HOST="127.0.0.1:8024")
        self.register()
        self.assertEqual(self.client.get("/admin/learning/question/add/").status_code, 200)
        self.assertEqual(self.client.get("/admin/learning/flashcard/add/").status_code, 200)
        self.assertEqual(self.client.get("/admin/auth/user/").status_code, 403)
        path = f"/admin/learning/topic/{self.topic.pk}/change/"
        self.assertContains(self.client.get(path), "original_version")
        payload = {"title": "Updated", "position": 0, "body": "New body", "section": "Test",
                   "published": "on", "original_version": 1, "_save": "Save"}
        self.assertEqual(self.client.post(path, payload).status_code, 302)
        self.assertEqual(self.get()["topics"][0]["body"], "New body")
        self.assertContains(self.client.post(path, payload), "Редакция изменилась")
        self.assertEqual(ContentRevision.objects.filter(model="topic").count(), 2)

    def test_late_offline_events_replayed_in_time_order(self):
        c = Flashcard.objects.create(topic=self.topic, front="Question", back="Reply", published=True)
        self.register()
        first = timezone.now() - timedelta(days=2)
        second = first + timedelta(days=1)
        self.post("review", cardId=c.pk, rating=2, eventId="later", at=second.isoformat())
        self.post("review", cardId=c.pk, rating=4, eventId="earlier", at=first.isoformat())
        self.assertEqual(c.schedule_set.get().state["last_review"], second.isoformat())
        self.post("review", 400, cardId=c.pk, rating=4, eventId="bad", at="bad date")

    def test_subject_level_only_counts_unseen_exposures(self):
        def attempt(correct, age, new):
            items, answers = [], {}
            for n in range(40):
                items.append({"id": n, "kind": "single" if n < 30 else "multiple",
                              "correct": ["A"], "fresh": new})
                if n < 30 or n < 30 + (correct - 30) // 2:
                    answers[str(n)] = ["A"]
                elif correct % 2 and n == 30 + (correct - 30) // 2:
                    answers[str(n)] = ["A", "B"]
            return Attempt(mode="exam", questions=items, answers=answers,
                           finished_at=timezone.now() - timedelta(days=age))
        a, b, familiar = attempt(34, 14, True), attempt(39, 7, True), attempt(50, 0, False)
        self.assertIsNone(level([a]))
        self.assertEqual(level([b, a]), "B2")
        self.assertEqual(level([familiar, b, a]), "B2")

    def test_invalid_auth_and_duplicate_email(self):
        self.post("auth/register", 400, email="bad-email", name="Valid name", password="test")
        self.assertEqual(self.post("auth/register", 400, email="a@b.test", name="Q", password="a"),
                         {"error": "weak"})
        self.register()
        self.post("auth/logout")
        self.post("auth/register", 409, email="Tester@Example.Test", name="A", password="X4!trial_password")
        self.assertEqual(User.objects.count(), 1)
