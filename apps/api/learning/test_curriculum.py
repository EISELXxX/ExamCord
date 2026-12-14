from datetime import timedelta
from io import StringIO

from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from .models import (BetaAccess, ContentRevision, CurriculumUnit, CurriculumVersion, Flashcard,
                     Skill, Subject, SubjectAccess, Topic)


class CurriculumTests(TestCase):
    def setUp(self):
        from .models import _publication_writes
        self.enterContext(_publication_writes())
        self.version = CurriculumVersion.objects.get(code="2026", subject_id="informatics")
        self.unit = self.version.units.get(official_code="04")
        self.other = self.version.units.get(official_code="05")

    def test_informatics_has_all_positions_but_no_published_materials(self):
        self.assertEqual(list(self.version.units.filter(required=True).order_by("official_code")
                              .values_list("section_code", flat=True)),
                         ["01", "01", "02", "02", "02", "03", "03", "04", "05", "05", "05", "06", "06"])
        self.assertEqual(self.unit.topic.code, "number-systems")
        self.assertEqual(self.other.topic.code, "logic")
        self.assertFalse(Topic.objects.filter(published=True).exists())
        self.assertEqual(set(Skill.objects.values_list("topic__code", flat=True)), {"logic", "number-systems"})
        self.assertIn("13/13", call_command("check_curriculum", stdout=StringIO()))

    def test_missing_optional_or_substituted_positions_cannot_pass(self):
        for changes in ({"required": False}, {"section_code": "05"}, {"official_code": "20"}):
            with self.subTest(changes=changes), transaction.atomic():
                CurriculumUnit.objects.filter(pk=self.unit.pk).update(**changes)
                with self.assertRaisesMessage(CommandError, "04"):
                    call_command("check_curriculum", stdout=StringIO())
                transaction.set_rollback(True)
        self.unit.delete()
        with self.assertRaisesMessage(CommandError, "04"):
            call_command("check_curriculum", stdout=StringIO())

    def test_subject_and_code_are_stable_and_skills_must_match(self):
        topic = self.unit.topic
        original = topic.pk
        topic.title = "Другое название"
        topic.save()
        self.assertEqual(self.unit.topic_id, original)
        self.assertEqual(Topic.objects.get(pk=original).code, "number-systems")
        topic.code = "new-code"
        with self.assertRaises(ValidationError):
            topic.save()
        topic.refresh_from_db()
        topic.subject_id = "biology"
        with self.assertRaises(ValidationError):
            topic.save()
        topic.refresh_from_db()
        with self.assertRaises(ValidationError):
            Skill.objects.create(subject_id="biology", code="mismatch", topic=topic, title="Wrong")
        foreign = Topic.objects.create(subject_id="biology", code=topic.code, section="X", title="X")
        self.unit.topic = foreign
        with self.assertRaises(ValidationError):
            self.unit.save()
        with self.assertRaises(ValidationError):
            Flashcard.objects.create(topic=topic, front="Q", back="A", skill=self.other.topic.skills.first())
        with self.assertRaises(ValidationError):
            Flashcard.objects.create(topic=topic, front="Q", back="A", published=True)
        card = Flashcard.objects.create(topic=topic, front="Q", back="A", skill=topic.skills.first())
        rev = ContentRevision.objects.get(model="flashcard", object_id=card.pk)
        self.assertEqual((rev.locale, rev.curriculum_id, rev.data["skill"]), ("ru", self.version.pk, card.skill_id))

    def test_period_is_checked_by_the_database(self):
        user = User.objects.create_user("test")
        with self.assertRaises(IntegrityError), transaction.atomic():
            SubjectAccess.objects.create(user=user, subject_id="informatics", source="invite",
                                         expires_at=timezone.now() - timedelta(days=1))

    def test_new_program_does_not_publish_previous_units_implicitly(self):
        beta, _ = BetaAccess.issue("Test", "infomat")
        self.client.force_login(beta.user)
        topic = self.unit.topic
        topic.body, topic.published = "Sample", True
        topic.save()
        card = Flashcard.objects.create(topic=topic, skill=topic.skills.first(), published=True, front="Q", back="A")
        data = self.client.get("/api/v1/state/").json()
        self.assertEqual(data["due"], [])
        from .models import TopicState
        TopicState.objects.create(user=beta.user, topic=topic, read=True)
        self.assertEqual(self.client.get("/api/v1/state/").json()["due"], [card.pk])
        self.version.status = "archived"
        self.version.save()
        replacement = CurriculumVersion.objects.create(subject_id="informatics", code="next", status="active",
                                                       source_url="https://example.test", source_hash="a" * 64)
        data = self.client.get("/api/v1/state/").json()
        self.assertIsNotNone(data["user"]["course"])
        self.assertEqual(data["topics"], [])
        self.assertEqual(data["due"], [])
        response = self.client.post("/api/v1/read/", {"topicId": topic.pk}, content_type="application/json",
                                    HTTP_X_ORBIT_SESSION=data["user"]["session"])
        self.assertEqual(response.status_code, 404)
        CurriculumUnit.objects.create(version=replacement, topic=topic, official_code="01", section_code="01")
        self.assertEqual(self.client.get("/api/v1/state/").json()["due"], [card.pk])

    def test_unprepared_units_cannot_be_published_during_the_pilot(self):
        topic = self.version.units.get(official_code="03").topic
        topic.body, topic.published = "Not in this pilot", True
        with self.assertRaises(ValidationError):
            topic.save()


class SubjectAccessCommandTests(TestCase):
    def command(self, **kwargs):
        return call_command("course_access", stdout=StringIO(), **kwargs)

    def test_explicit_assignment_preview_expiry_and_revocation(self):
        user = User.objects.create_user("student@example.test", "student@example.test", "Pass_65432")
        self.client.force_login(user)
        args = dict(user_id=user.pk, action="grant", track="infomat", subject="informatics", days=10)
        self.command(**args)
        self.assertFalse(SubjectAccess.objects.exists())
        self.assertIsNone(self.client.get("/api/v1/state/").json()["user"]["track"])
        self.command(**args, apply=True)
        profile = self.client.get("/api/v1/state/").json()["user"]
        self.assertEqual(profile["track"], "infomat")
        self.assertIsNotNone(profile["course"]["expiresAt"])
        self.assertFalse(profile["staff"])
        self.command(user_id=user.pk, action="revoke", subject="informatics", apply=True)
        profile = self.client.get("/api/v1/state/").json()["user"]
        self.assertIsNone(profile["course"])
        self.assertEqual(profile["track"], "infomat")

    def test_pair_and_released_subject_are_both_required(self):
        beta, _ = BetaAccess.issue("Test", "geo_bio")
        for track, subject in (("infomat", "informatics"), ("geo_bio", "informatics"), ("geo_bio", "biology")):
            with self.assertRaises(CommandError):
                self.command(user_id=beta.user_id, action="grant", subject=subject, track=track, apply=True)
        self.assertFalse(beta.user.subject_access.exists())
        beta.refresh_from_db()
        self.assertEqual(beta.track, "geo_bio")

    def test_disabling_subject_or_archiving_curriculum_closes_access(self):
        beta, _ = BetaAccess.issue("Test", "infomat")
        self.client.force_login(beta.user)
        for model, changes in [(Subject, {"available": False}), (CurriculumVersion, {"status": "archived"})]:
            with transaction.atomic():
                model.objects.update(**changes)
                self.assertIsNone(self.client.get("/api/v1/state/").json()["user"]["course"])
                transaction.set_rollback(True)
