from django.db import IntegrityError
from django.test import TestCase, override_settings

from . import models
from .views import session_tag


class FounderTests(TestCase):
    def post(self, path, status=200, **data):
        r = self.client.post(f"/api/v1/{path}/", data, content_type="application/json",
                             HTTP_X_ORBIT_SESSION=session_tag(self.client.session.session_key))
        self.assertEqual(r.status_code, status)
        return r.json()

    def test_beta_cannot_claim_founder_access(self):
        beta, token = models.BetaAccess.issue("Test", "infomat")
        self.post("auth/beta", code=token)
        state = self.post("profile", name="Test", founder=True, founderSubjects=["biology"])
        self.assertNotIn("founderSubjects", state["user"])
        self.post("subject", 403, subject="biology")
        self.assertEqual(self.client.get("/admin/").status_code, 302)
        self.assertEqual(beta.user.subject_access.count(), 1)

    @override_settings(FULL_EXAM_ENABLED=True)
    def test_switch_preserves_track_and_isolates_materials_and_progress(self):
        self.enterContext(models._publication_writes())
        owner, token = models.Founder.issue("Owner")
        topic = models.Topic.objects.get(code="logic")
        topic.published, topic.body = True, "Sample"
        topic.save()
        state = self.post("auth/beta", code=token)
        self.assertFalse(state["user"]["staff"])
        self.assertEqual(state["user"]["track"], "infomat")
        self.assertEqual(state["user"]["course"]["subject"], "informatics")
        self.assertEqual({s["code"] for s in state["user"]["founderSubjects"]},
                         set(models.Subject.objects.values_list("pk", flat=True)))
        self.post("bookmark", topicId=topic.pk, saved=True)
        self.post("subject", 403, subject="biology", ownerId=owner.beta.user_id + 1)
        self.post("subject", 404, subject="unknown")
        for item in state["user"]["founderSubjects"]:
            code = item["code"]
            if code == "informatics":
                continue
            selected = self.post("subject", subject=code)
            self.assertEqual(selected["user"]["track"], "infomat")
            self.assertEqual(selected["user"]["course"]["subject"], code)
            self.assertEqual(selected["topics"], [])
            self.assertEqual(selected["saved"], [])
            self.post("read", 404, topicId=topic.pk)
            self.post("attempts/start", 409, mode="exam")
        self.post("auth/logout")
        self.assertEqual(self.post("auth/beta", code=token)["user"]["course"]["subject"], code)
        self.assertEqual(self.post("subject", subject="informatics")["saved"], [topic.pk])
        owner.beta.user.subject_access.filter(subject_id="biology").update(status="revoked")
        self.post("subject", 404, subject="biology")
        self.assertFalse(owner.beta.user.is_superuser)

    def test_founder_is_unique_and_new_subjects_are_included(self):
        owner, _ = models.Founder.issue("Owner")
        with self.assertRaises(IntegrityError):
            models.Founder.issue("Duplicate")
        self.assertEqual(models.BetaAccess.objects.count(), 1)
        models.Subject.objects.create(code="physics", title="Physics")
        self.assertTrue(owner.beta.user.subject_access.filter(subject_id="physics").exists())

    def test_profiles_and_common_preview_never_create_grants(self):
        from .access import COMMON, TRACK_SUBJECTS
        for track, pair in TRACK_SUBJECTS.items():
            beta, token = models.BetaAccess.issue("Test", track)
            self.client.force_login(beta.user)
            initial = self.client.get("/api/v1/state/").json()["user"]
            self.assertEqual([s["code"] for s in initial["subjects"]], [*pair, *COMMON])
            self.assertEqual(initial["selectedSubject"], pair[0])
            grants = beta.user.subject_access.count()
            for code in (pair[1], *COMMON):
                data = self.post("subject", subject=code)
                self.assertEqual(data["user"]["selectedSubject"], code)
                self.assertIsNone(data["user"]["course"])
                self.assertEqual(data["topics"], [])
                self.post("attempts/start", 403, mode="exam")
            self.assertEqual(self.client.get("/api/v1/state/").json()["user"]["selectedSubject"], COMMON[-1])
            self.assertEqual(beta.user.subject_access.count(), grants)
            self.post("subject", 403, subject="informatics" if track != "infomat" else "biology")

    def test_two_live_courses_keep_separate_progress_and_attempts(self):
        self.enterContext(models._publication_writes())
        beta, _ = models.BetaAccess.issue("Test", "infomat")
        self.client.force_login(beta.user)
        math = models.Subject.objects.get(pk="mathematics")
        math.available = True
        math.save()
        program = math.curricula.create(code="test", status="active", source_hash="a"*64)
        topic = models.Topic.objects.create(subject=math, code="algebra", title="Algebra", section="Math")
        program.units.create(topic=topic, section_code="01", official_code="01")
        skill = topic.skills.create(subject=math, code="eq", title="Equations")
        topic.body, topic.published = "Algebra", True
        topic.save()
        self.assertIsNone(self.post("subject", subject=math.pk)["user"]["course"])
        grant = models.SubjectAccess.objects.create(user=beta.user, subject=math, source="invite")
        old = beta.user.attempt_set.create(subject_id="informatics", mode="exam", title="Test", questions=[])
        self.assertEqual(self.client.get("/api/v1/state/").json()["topics"][0]["id"], topic.pk)
        self.post("read", topicId=topic.pk)
        for index in range(5):
            models.Question.objects.create(topic=topic, skill=skill, text=f"Math {index}", published=True,
                options=[{"id":"A","text":"1"},{"id":"B","text":"2"}], correct=["A"], explanation="1")
        play = self.post("attempts/start", topicId=topic.pk, mode="quiz")
        other = self.post("subject", subject="informatics")
        self.assertEqual(other["read"], [])
        self.assertEqual(other["active"]["id"], old.pk)
        self.post("attempts/finish", 404, attemptId=play["id"])
        self.post("read", 403, topicId=topic.pk, subject="mathematics")
        back = self.post("subject", subject=math.pk)
        self.assertEqual(back["active"], play)
        self.assertEqual(back["read"], [topic.pk])
        grant.status = "revoked"
        grant.save()
        self.assertIsNone(self.client.get("/api/v1/state/").json()["user"]["course"])

    def test_ent_plan_persists_across_subjects_and_is_private(self):
        beta, _ = models.BetaAccess.issue("Test", "law_history")
        self.client.force_login(beta.user)
        initial = self.client.get("/api/v1/state/").json()["user"]["planner"]
        self.assertEqual([r["code"] for r in initial["rows"][:2]], ["law", "world-history"])
        data = dict(track="law_history", scores=[46, 44, 17, 9, 9], locked=[False]*5,
                    manual=[42, None, 15, 8, 8], date="2027-05-25", target=125, version=0)
        for changes in ({"scores":[51,39,17,9,9]}, {"target":120}, {"manual":[False]*5},
                        {"scores":[50,50,14,1,10]}, {"date":"invalid"}):
            self.post("plan", 400, **(data | changes))
        self.post("plan", 403, **(data | {"track":"infomat"}))
        self.post("plan", **data)
        self.post("plan", 409, **data)
        plan = self.post("subject", subject="world-history")["user"]["planner"]["plan"]
        self.assertEqual(plan["scores"], data["scores"])
        self.assertIsNone(self.post("plan", version=1, track="law_history", reset=True)["user"]["planner"]["plan"])
        another, _ = models.BetaAccess.issue("Other", "law_history")
        self.client.force_login(another.user)
        self.assertEqual(self.client.get("/api/v1/state/").json()["user"]["planner"]["version"], 0)
