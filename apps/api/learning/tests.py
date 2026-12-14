from datetime import timedelta
from io import StringIO

from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from .views import session_tag
from .models import (Attempt, BetaAccess, ContentRevision, CurriculumVersion, Flashcard, LocalSetup,
                     Question, Review, Topic)
from .assessment import points, level


def appoint(email, **kwargs):
    return call_command("appoint_editor", email=email, stdout=StringIO(), **kwargs)


class EditorAppointmentTests(TestCase):
    def setUp(self):
        self.email = "owner@example.test"
        self.user = User.objects.create_user(self.email, self.email, "Synthetic_pass_5632")

    def test_preview_and_invalid_confirmations_do_not_claim_the_slot(self):
        self.assertIn(f"--user-id {self.user.pk}", appoint(self.email.upper()))
        for address, options in [
            (self.email, {}),
            (self.email, {"user_id": self.user.pk + 1}),
            ("missing@example.test", {"user_id": self.user.pk}),
            ("", {"user_id": self.user.pk}),
        ]:
            with self.subTest(address=address, options=options), self.assertRaises(CommandError):
                appoint(address, apply=True, **options)
        self.assertFalse(LocalSetup.objects.exists())
        self.assertFalse(User.objects.filter(is_staff=True).exists())
        self.assertFalse(self.user.user_permissions.exists())

    def test_appointment_is_limited_idempotent_and_cannot_be_transferred(self):
        other = User.objects.create_user("other@example.test", "other@example.test", "Synthetic_pass_7372")
        for _ in range(2):
            appoint(self.email, user_id=self.user.pk, apply=True)
        editor = User.objects.get(pk=self.user.pk)
        self.assertTrue(editor.is_staff)
        self.assertFalse(editor.is_superuser)
        self.assertEqual(editor.password, self.user.password)
        self.assertEqual(editor.get_all_permissions(), {
            f"learning.{action}_{model}" for model in ("topic", "flashcard", "question")
            for action in ("view", "add", "change")
        })
        with self.assertRaises(CommandError):
            appoint(other.email, user_id=other.pk, apply=True)
        self.assertEqual(LocalSetup.objects.get().owner_id, editor.pk)
        other.refresh_from_db()
        self.assertFalse(other.is_staff)
        self.assertFalse(other.user_permissions.exists())

    def test_preserves_legacy_owner(self):
        other = User.objects.create_user("other@example.test", "other@example.test", "Synthetic_pass_7372")
        LocalSetup.objects.create(pk=1, owner=self.user)
        with self.assertRaises(CommandError):
            appoint(other.email, user_id=other.pk, apply=True)
        self.assertEqual(LocalSetup.objects.get().owner_id, self.user.pk)
        self.assertFalse(User.objects.filter(is_staff=True).exists())

    def test_rejects_extra_permissions_without_consuming_slot(self):
        from django.contrib.auth.models import Permission

        perm = Permission.objects.get(content_type__app_label="learning", codename="delete_topic")
        self.user.user_permissions.add(perm)
        with self.assertRaises(CommandError):
            appoint(self.email, user_id=self.user.pk, apply=True)
        self.assertFalse(LocalSetup.objects.exists())
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_staff)
        self.assertEqual(self.user.get_all_permissions(), {"learning.delete_topic"})

    def test_rejects_beta_even_if_it_has_matching_login_fields(self):
        beta, _ = BetaAccess.issue("Test", "chem_bio")
        beta.user.email = beta.user.username = "beta@example.test"
        beta.user.set_password("Synthetic_pass_8231")
        beta.user.save()
        with self.assertRaises(CommandError):
            appoint(beta.user.email, user_id=beta.user.pk, apply=True)
        self.assertFalse(LocalSetup.objects.exists())
        beta.user.refresh_from_db()
        self.assertFalse(beta.user.is_staff)
        self.assertFalse(beta.user.user_permissions.exists())

    def test_rejects_inactive_superuser_and_ambiguous_addresses(self):
        for changes in ({"is_active": False}, {"is_active": True, "is_superuser": True}):
            User.objects.filter(pk=self.user.pk).update(**changes)
            with self.assertRaises(CommandError):
                appoint(self.email, user_id=self.user.pk, apply=True)
        User.objects.filter(pk=self.user.pk).update(is_superuser=False)
        User.objects.create_user("alias", self.email.upper(), "Synthetic_pass_7132")
        with self.assertRaises(CommandError):
            appoint(self.email, user_id=self.user.pk, apply=True)
        self.assertFalse(LocalSetup.objects.exists())
        self.assertFalse(User.objects.filter(is_staff=True).exists())


class EndpointTests(TestCase):
    def get(self):
        return self.client.get("/api/v1/state/").json()

    def post(self, route, expected=200, **payload):
        r = self.client.post(f"/api/v1/{route}/", payload, content_type="application/json",
                             HTTP_X_ORBIT_SESSION=session_tag(self.client.session.session_key))
        self.assertEqual(r.status_code, expected, r.content[:200])
        return r.json()

    def register(self, email="tester@example.test"):
        user = self.post("auth/register", name="Тестер", email=email, password="X4!trial_password")["user"]
        call_command("course_access", user_id=user["id"], action="grant", subject="informatics",
                     track="infomat", apply=True, stdout=StringIO())
        return self.get()

    def test_uninvited_registration_and_profile_cannot_claim_a_course(self):
        data = self.post("auth/register", name="Новичок", email="newcomer@example.test",
                         password="X4!trial_password", track="infomat", subject="informatics")
        self.assertIsNone(data["user"]["track"])
        self.assertIsNone(data["user"]["course"])
        self.assertEqual(data["topics"], [])
        self.post("read", 403, topicId=self.topic.pk)
        self.post("attempts/start", 403, mode="exam")
        self.post("profile", name="Тест", track="infomat", course={"subject": "informatics"})
        self.assertIsNone(self.get()["user"]["track"])
        self.post("auth/logout")
        login = self.post("auth/login", email="newcomer@example.test", password="X4!trial_password")
        self.assertIsNone(login["user"]["course"])
        self.assertEqual(login["topics"], [])

    def test_closed_grants_return_no_activity_and_deny_all_actions(self):
        access, token = BetaAccess.issue("Tester", "infomat")
        card = self.card()
        q = self.question()
        for i in range(4):
            self.question(text=f"Quiz {i}")
        opened = self.post("auth/beta", code=token)
        self.assertEqual(opened["user"]["course"]["subject"], "informatics")
        attempt = self.post("attempts/start", mode="quiz", topicId=self.topic.pk)
        self.post("bookmark", topicId=self.topic.pk, saved=True)
        now = timezone.now()
        for status, start, end in [
            ("active", -2, -1), ("active", 1, 2), ("revoked", -1, 2),
        ]:
            access.user.subject_access.update(status=status, starts_at=now + timedelta(days=start),
                                            expires_at=now + timedelta(days=end))
            state = self.get()
            self.assertEqual(state["user"]["track"], "infomat")
            self.assertIsNone(state["user"]["course"])
            self.assertIsNone(state["active"])
            for field in ("topics", "history", "read", "saved", "reviewed", "due"):
                self.assertEqual(state[field], [])
            self.post("read", 403, topicId=self.topic.pk)
            self.post("bookmark", 403, topicId=self.topic.pk)
            self.post("review", 403, cardId=card.pk, eventId="x", rating=3)
            self.post("attempts/start", 403, mode="exam")
            self.post("attempts/answer", 403, attemptId=attempt["id"], questionId=q.pk, answer=["A"])
            self.post("attempts/finish", 403, attemptId=attempt["id"])
        self.assertEqual(Attempt.objects.get().answers, {})
        self.assertIsNone(Attempt.objects.get().finished_at)
        self.assertFalse(Review.objects.exists())
        self.assertEqual(access.user.topicstate_set.get().saved, True)

    def test_cross_subject_ids_and_history_are_outside_the_granted_scope(self):
        access, token = BetaAccess.issue("Tester", "infomat")
        user = access.user
        other = Topic.objects.create(subject_id="biology", code="foreign", title="Foreign",
                                     section="Foreign", body="Private")
        program = CurriculumVersion.objects.create(subject_id="biology", code="fixture", status="active",
                                                   source_hash="a" * 64, source_url="https://example.test")
        program.units.create(topic=other, official_code="01", section_code="01")
        other.skills.create(subject_id="biology", code="test", title="Other")
        other.published = True
        other.save()
        card = self.card(other)
        q = self.question(topic=other)
        user.topicstate_set.create(topic=other, read=True, saved=True)
        user.schedule_set.create(card=card, due=timezone.now(), state={})
        user.attempt_set.create(subject_id="biology", mode="exam", title="Foreign",
                                finished_at=timezone.now(), questions=[])
        other_play = user.attempt_set.create(subject_id="biology", topic=other, title="Foreign",
                                             mode="quiz", questions=[])
        state = self.post("auth/beta", code=token)
        self.assertEqual([t["id"] for t in state["topics"]], [self.topic.pk])
        self.assertEqual(state["topics"][0]["subject"], "informatics")
        for key in ("due", "reviewed", "history", "read", "saved"):
            self.assertEqual(state[key], [])
        self.assertIsNone(state["active"])
        self.post("read", 404, topicId=other.pk)
        self.post("bookmark", 404, topicId=other.pk)
        self.post("review", 404, cardId=card.pk, eventId="x", rating=2)
        self.post("attempts/start", 404, mode="quiz", topicId=other.pk)
        self.post("attempts/answer", 404, attemptId=other_play.pk, questionId=q.pk, answer=["A"])
        self.post("attempts/finish", 404, attemptId=other_play.pk)
        self.post("attempts/start", 403, mode="exam", subject="biology")
        self.question()
        self.post("attempts/start", 409, mode="quiz", topicId=self.topic.pk)

    def setUp(self):
        from django.core.cache import cache
        from .models import _publication_writes
        cache.clear()  # The auth rate limit is per client, unrelated tests share a loopback address.
        # Synthetic C1 fixtures, including the 160-question exam bank.
        self.enterContext(_publication_writes())
        self.topic = Topic.objects.get(subject_id="informatics", code="number-systems")
        self.topic.body, self.topic.published = "T", True
        self.topic.save()

    def card(self, topic=None):
        topic = topic or self.topic
        return Flashcard.objects.create(topic=topic, skill=topic.skills.first(), front="Q", back="A", published=True)

    def question(self, **changes):
        topic = changes.get("topic", self.topic)
        data = dict(topic=topic, skill=topic.skills.first(), text="Fixture", options=[{"id": s, "text": s} for s in "ABCD"],
                    correct=["A"], explanation="Test explanation", published=True)
        return Question.objects.create(**(data | changes))

    def test_private_intake(self):
        data = dict(track='infomat', grade='11', language='ru', year=2027, date=None,
                    bio='private', university='', major='', funding='grant', last=None,
                    minimum=100, target=120, favorite='informatics', ratings=[3]*5,
                    formats=['read'], challenges='', minutes=60, days=[1], time='any')
        self.post('survey', 401, **data)
        self.post('auth/register', name='Test', email='x@example.test', password='X4!trial_password')
        self.post('survey', 400, **(data | dict(target=80)))
        user = self.post('survey', **data)['user']
        self.assertIsNone(user['course'])
        self.assertEqual(user['intake'], data)
        self.post('placement', 403, action='start')
        self.post('auth/logout')
        self.assertEqual(self.register()['user']['intake'], {})

    def test_placement_is_low_stakes(self):
        for x in range(3):
            self.question(text=str(x))
        self.register()
        def call(action, status=200, **args):
            return self.post('placement', status, action=action, subject='informatics', **args)
        self.post('placement', 403, subject='biology', action='start')
        run = call('start')
        self.assertEqual(len(run['questions']), 2)
        self.assertNotIn('correct', run['questions'][0])
        key = dict(token=run['token'])
        call('finish', 400, **key)
        call('answer', 400, **key, index=0, choice='X')
        call('answer', **key, index=0, choice='B')
        self.assertEqual(call('resume', **key)['answers'], {'0': 'B'})
        call('answer', **key, index=1, choice='A')
        report = call('finish', **key)
        self.assertEqual(len(report['review']), 1)
        self.assertEqual(call('review')['review'], report['review'])
        for question in Question.objects.filter(topic=self.topic):
            question.published = False
            question.save()
        self.assertEqual(call('review')['review'], [])
        self.assertEqual(report['state']['history'], [])
        self.assertEqual(self.get()['user']['placement']['result']['rows'][0]['correct'], 1)
        call('finish', 409, **key)

    def test_all_variants_reachable(self):
        ids = set()
        for mode, count in (("quiz", 22), ("test", 32)):
            for i in range(count):
                ids.add(self.question(mode=mode, text=f"{mode}-{i}", family=f"{mode}-family-{i%13}").pk)
        topic = self.register()["topics"][0]
        seen = set()
        for mode, lengths in topic["forms"].items():
            for number, size in enumerate(lengths, 1):
                play = self.post("attempts/start", topicId=topic["id"], mode=mode, form=number)
                batch = {q["id"] for q in play["questions"]}
                self.assertEqual(len(batch), size)
                self.assertFalse(batch & seen)
                seen.update(batch)
                self.post("attempts/finish", attemptId=play["id"])
        self.assertEqual(seen, ids)

    def test_fixed_forms_and_mini(self):
        other = Topic.objects.get(code="logic")
        other.published, other.body = True, "T"
        other.save()
        for topic in (self.topic, other):
            for i in range(30):
                self.question(topic=topic, text=f"{topic.code}-{i}", mode="quiz" if i < 15 else "test")
        self.assertTrue(self.register()["miniReady"])
        used = set()
        for topic in (self.topic, other):
            for mode, number in [("quiz", 1), ("quiz", 2), ("quiz", 3), ("test", 1)]:
                data = dict(topicId=topic.pk, mode=mode, form=number)
                play = self.post("attempts/start", **data)
                self.assertEqual(play, self.post("attempts/start", **data))
                ids = {q["id"] for q in play["questions"]}
                self.assertEqual(len(ids), 5 if mode == "quiz" else 10)
                self.assertFalse(used & ids)
                used.update(ids)
                result = self.post("attempts/finish", attemptId=play["id"])
                self.assertEqual((result["score"], result["maxScore"]), (0, len(ids)))
        mini = self.post("attempts/start", mode="test", purpose="mini")
        self.assertEqual(mini["purpose"], "mini")
        self.assertFalse(used.intersection(q["id"] for q in mini["questions"]))
        self.assertEqual(self.get()["active"], mini)
        self.post("attempts/finish", attemptId=mini["id"])
        self.assertEqual(self.get()["level"], None)
        self.assertEqual([v["n"] for v in self.get()["skills"]], [15, 15])
        self.assertEqual(self.get()["skills"][0]["percent"], 5.9)
        from unittest.mock import patch
        with patch("learning.assessment.points", side_effect=AssertionError):
            self.assertEqual(self.post("attempts/finish", attemptId=mini["id"])["maxScore"], 10)

    def test_budget_and_replay(self):
        cards = [self.card() for _ in range(22)]
        self.assertEqual(self.register()["due"], [])
        data = dict(cardId=cards[0].pk, eventId="e", rating=3, revision=cards[0].version)
        self.post("review", 409, **data)
        self.assertEqual(len(self.post("read", topicId=self.topic.pk)["due"]), 10)
        self.post("cards/limit", 400, limit=21)
        self.assertEqual(len(self.post("cards/limit", limit=20)["due"]), 20)
        self.post("cards/limit", limit=1)
        self.assertEqual(self.post("review", **data)["newAvailable"], 0)
        self.post("review", **data)
        self.post("review", 409, **data, at=timezone.now().isoformat())
        self.post("review", 409, cardId=cards[1].pk, eventId="another", rating=4)
        for _ in range(2):
            self.assertEqual(self.post("bookmark", topicId=self.topic.pk, saved=True)["saved"], [self.topic.pk])
        self.assertEqual(Review.objects.count(), 1)

    def test_partial_quiz_does_not_start(self):
        for i in range(4):
            self.question(text=f"Quiz {i}")
        self.register()
        self.post("attempts/start", 409, topicId=self.topic.pk, mode="quiz")
        self.assertEqual(self.get()["history"], [])

    def test_empty_install_and_csrf(self):
        self.topic.published = False
        self.topic.save()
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
    def test_first_registration_is_not_staff_even_with_legacy_flag(self):
        self.client = Client(HTTP_HOST="localhost:8024")
        self.assertFalse(self.register()["user"]["staff"])
        self.assertFalse(LocalSetup.objects.exists())
        self.assertEqual(self.client.get("/admin/").status_code, 302)
        self.assertFalse(User.objects.get().is_superuser)
        self.assertEqual(self.post("auth/logout")["user"], None)
        self.assertFalse(self.register("other@example.test")["user"]["staff"])
        self.assertEqual(self.client.get("/admin/").status_code, 302)
        self.post("auth/logout")
        self.post("auth/login", 401, email="tester@example.test", password="wrong")
        self.post("auth/login", email="tester@example.test", password="X4!trial_password")
        self.assertEqual(self.post("profile", name="Имя")["user"]["name"], "Имя")

    def test_non_owner_and_drafts(self):
        draft = Topic.objects.get(subject_id="informatics", code="logic")
        self.question(topic=draft)
        self.question(published=False)
        self.assertEqual(self.get()["topics"], [])
        self.assertFalse(self.register()["user"]["staff"])
        self.assertEqual(len(self.get()["topics"]), 1)
        self.assertEqual(self.get()["topics"][0]["quizCount"], 0)
        self.post("read", 404, topicId=draft.pk)
        self.post("attempts/start", 409, topicId=self.topic.pk, mode="test")

    def test_beta_is_separate_from_editor(self):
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
        student = self.register()["user"]
        self.assertFalse(student["staff"])
        self.assertFalse(student["beta"])
        self.assertEqual(student["track"], "infomat")

    def test_beta_rotation_isolation_and_disable(self):
        from .models import BetaAccess
        a, first = BetaAccess.issue("A", "infomat")
        b, second = BetaAccess.issue("B", "infomat")
        self.assertNotEqual(first, second)
        self.assertEqual(self.post("auth/beta", code=first)["user"]["track"], "infomat")
        self.post("bookmark", topicId=self.topic.pk, saved=True)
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

    def test_online_session_fencing_and_revocation(self):
        a, code = BetaAccess.issue("Tester", "infomat")
        old = self.post("auth/beta", code=code)["user"]["session"]
        new = self.post("auth/beta", code=code)["user"]["session"]
        self.assertNotEqual(new, old)
        for route in ("profile", "auth/logout"):
            res = self.client.post("/api/v1/"+route+"/", {"name": "Wrong"}, content_type="application/json",
                                   HTTP_X_ORBIT_SESSION=old)
            self.assertEqual(res.status_code, 409)
        self.assertEqual(self.get()["user"]["name"], "Tester")
        self.assertEqual(self.client.post("/api/v1/profile/", {}, content_type="application/json").status_code, 409)
        a.user.is_active = False
        a.user.save(update_fields=["is_active"])
        self.assertIsNone(self.get()["user"])
        self.post("profile", 401, name="Wrong")

    def test_late_logout_never_clears_a_new_cookie(self):
        from django.conf import settings
        a, first = BetaAccess.issue("Alpha", "infomat")
        b, second = BetaAccess.issue("Bravo", "infomat")
        session = self.post("auth/beta", code=first)["user"]["session"]
        response = self.client.post("/api/v1/auth/logout/", {}, content_type="application/json",
                                    HTTP_X_ORBIT_SESSION=session)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn(settings.SESSION_COOKIE_NAME, response.cookies)
        self.assertIsNone(self.get()["user"])
        self.post("auth/beta", code=second)
        for path in ("auth/logout", "bookmark"):
            response = self.client.post(f"/api/v1/{path}/", {"topicId": self.topic.pk},
                                        content_type="application/json", HTTP_X_ORBIT_SESSION=session)
            self.assertEqual(response.status_code, 409)
        self.assertEqual(self.get()["user"]["id"], b.user_id)
        self.assertEqual(self.get()["saved"], [])

    def test_review_delivery_and_explicit_rejections(self):
        self.register()
        card = self.card()
        self.post("read", topicId=self.topic.pk)
        data = dict(cardId=card.pk, eventId="lost-response", rating=3, ackOnly=True)
        self.assertEqual(self.post("review", 400, at="bad", **data)["error"], "invalid_at")
        first = self.post("review", **data)
        self.assertEqual(first["ack"], "lost-response")
        card.published = False
        card.save()
        self.assertEqual(self.post("review", **data), first)
        self.assertEqual(Review.objects.count(), 1)
        self.assertEqual(self.post("review", 410, **(data | {"eventId":"new"}))["error"], "archived")

    def test_browser_registration_csrf_and_explicit_editor(self):
        c = Client(enforce_csrf_checks=True, HTTP_HOST="127.0.0.1:8024")
        token = c.get("/api/v1/state/").cookies["csrftoken"].value
        registration = c.post("/api/v1/auth/register/", {
            "email": "editor@example.test", "name": "Editor", "password": "Synthetic_code_4672",
        }, content_type="application/json", HTTP_X_CSRFTOKEN=token, HTTP_ORIGIN="http://127.0.0.1:8024")
        self.assertEqual(registration.status_code, 200)
        user = registration.json()["user"]
        self.assertFalse(user["staff"])
        self.assertEqual(c.get("/admin/").status_code, 302)
        appoint(user["email"], user_id=user["id"], apply=True)
        self.assertEqual(c.get("/admin/learning/topic/add/").status_code, 403)
        self.assertEqual(c.get("/admin/learning/contentdraft/").status_code, 200)
        self.assertEqual(c.get("/admin/auth/user/").status_code, 403)

    def test_track_hides_existing_progress_and_denies_direct_actions(self):
        from .models import BetaAccess
        access, token = BetaAccess.issue("Test", "infomat")
        card = self.card()
        q = self.question()
        for i in range(4):
            self.question(text=f"Quiz {i}")
        self.post("auth/beta", code=token)
        self.post("read", topicId=self.topic.pk)
        self.post("bookmark", topicId=self.topic.pk, saved=True)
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
        c = self.card()
        self.assertEqual(self.register()["due"], [])
        self.assertEqual(self.post("bookmark", topicId=self.topic.pk, saved=True)["saved"], [self.topic.pk])
        self.assertEqual(self.post("read", topicId=self.topic.pk)["read"], [self.topic.pk])
        for _ in range(2):
            self.assertEqual(self.post("review", cardId=c.id, rating=3, eventId="id-1")["reviewed"], [c.pk])
        self.assertEqual(Review.objects.count(), 1)
        self.post("review", 409, cardId=c.id, rating=2, eventId="id-1")
        self.assertEqual(self.post("bookmark", topicId=self.topic.pk, saved=False)["saved"], [])

    def test_offline_review_cannot_cross_accounts(self):
        c = self.card()
        owner_id = self.register()["user"]["id"]
        self.post("auth/logout")
        self.register("student@example.test")
        error = self.post("review", 403, cardId=c.pk, rating=3, eventId="id-1", ownerId=owner_id)
        self.assertEqual(error, {"error": "auth"})
        self.assertFalse(Review.objects.exists())

    def test_quiz_feedback_no_answer_leak_and_snapshot(self):
        q = self.question()
        for i in range(4):
            self.question(text=f"Quiz {i}")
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
        for i in range(9):
            self.question(mode="test", text=f"Test {i}")
        a = self.post("attempts/start", mode="test", topicId=self.topic.pk)["id"]
        d = {"attemptId": a, "questionId": q.pk}
        for answer in [["", "D"], [], ["A", ""]]:
            self.assertEqual(self.post("attempts/answer", **d, answer=answer), {"saved": True})
        Attempt._base_manager.filter(pk=a).update(deadline=timezone.now() - timedelta(seconds=1))
        self.post("attempts/answer", 409, **d, answer=["A", "D"])
        self.assertEqual(self.get()["history"][0]["score"], 1)

    @override_settings(FULL_EXAM_ENABLED=True)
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
                # Simulate the passage of time on isolated synthetic records.
                Attempt._base_manager.filter(pk=a.pk).update(started_at=a.started_at, finished_at=a.finished_at)
        self.assertEqual(len(exposed), 160)
        self.assertEqual(self.get()["level"], "A1")
        for q in Question.objects.filter(kind="context"):
            q.context = "same"
            q.save()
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

    def test_admin_editor_cannot_bypass_drafts(self):
        self.client = Client(HTTP_HOST="127.0.0.1:8024")
        user = self.register()["user"]
        appoint(user["email"], user_id=user["id"], apply=True)
        self.assertEqual(self.client.get("/admin/learning/question/add/").status_code, 403)
        self.assertEqual(self.client.get("/admin/learning/flashcard/add/").status_code, 403)
        self.assertEqual(self.client.get("/admin/auth/user/").status_code, 403)
        path = f"/admin/learning/topic/{self.topic.pk}/change/"
        self.assertEqual(self.client.get(path).status_code, 200)
        payload = {"title": "Updated", "position": 0, "body": "New body", "section": "Test",
                   "published": "on", "original_version": 1, "_save": "Save"}
        self.assertEqual(self.client.post(path, payload).status_code, 403)
        self.assertEqual(self.get()["topics"][0]["body"], "T")
        self.assertEqual(ContentRevision.objects.filter(model="topic").count(), 1)

    def test_late_offline_events_replayed_in_time_order(self):
        c = self.card()
        self.register()
        self.post("read", topicId=self.topic.pk)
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
