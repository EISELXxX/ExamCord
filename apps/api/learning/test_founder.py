from django.db import IntegrityError
from django.test import TestCase, override_settings

from . import models


class FounderTests(TestCase):
    def post(self, path, status=200, **data):
        r = self.client.post(f"/api/v1/{path}/", data, content_type="application/json")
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
        self.post("bookmark", topicId=topic.pk)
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
