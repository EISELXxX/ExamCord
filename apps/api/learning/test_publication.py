from unittest.mock import patch

from django.contrib.auth.models import User
from django.core.exceptions import PermissionDenied, ValidationError
from django.forms.models import model_to_dict
from django.test import TestCase
from django.utils import timezone

from . import assessment, models as m


class ReleaseFixture:
    def setUp(self):
        self.actor = User.objects.create_superuser("editor", password="test")
        self.topic = m.Topic.objects.get(code="logic")
        self.skill = self.topic.skills.first().pk
        self.refs = [{"rights": "own", "reference": "Учебный пример"}]
        self.lesson = dict(title="Логика", section="Раздел", description="", position=5,
                           body="Проверенный текст", published=True)
        self.card = dict(front="Лицевая", back="Оборот", published=True, skill=self.skill)
        self.question = dict(mode="quiz", kind="single", family="sample", difficulty="A", text="Пример",
                             context="", options=[{"id": c, "text": c} for c in "AB"], pairs=[],
                             correct=["A"], explanation="Первый разбор", published=True, skill=self.skill)

    def save(self, kind, data, previous=None, **changes):
        from . import publication as pub
        params = dict(actor=self.actor, topic_id=self.topic.pk, entity_type=kind, external_id=kind,
                      live_id=self.topic.pk if kind == "topic" else None,
                      expected=0, base_version=0, payload=data, source_refs=self.refs)
        if previous:
            params.update(live_id=previous.live_id, expected=previous.draft_revision,
                          base_version=previous.base_version)
        return pub.save_draft(**(params | changes))

    def approve(self, draft):
        from . import publication as pub
        return pub.approve(draft.pk, draft.draft_revision, draft.payload_hash, actor=self.actor)

    def publish(self, *drafts):
        from . import publication as pub
        return pub.publish(self.topic.pk, {d.pk: d.draft_revision for d in drafts}, actor=self.actor)

    def initial(self):
        drafts = [self.approve(self.save(k, v)) for k, v in
                  (("topic", self.lesson), ("flashcard", self.card), ("question", self.question))]
        release = self.publish(*drafts)
        for draft in drafts:
            draft.refresh_from_db()
        return release, *drafts


class PublicationTests(ReleaseFixture, TestCase):
    def test_reserved_identity_withdrawal_and_reopening(self):
        from . import publication as pub
        draft = self.save("flashcard", self.card)
        self.assertIsNone(draft.live_id)
        with self.assertRaises(pub.Conflict):
            self.save("flashcard", self.card | {"front": "Двойник"})
        self.assertEqual(m.ContentDraft.objects.count(), 1)
        pub.withdraw(draft.pk, draft.draft_revision, actor=self.actor)
        lesson = self.approve(self.save("topic", self.lesson))
        self.publish(lesson)
        self.assertFalse(m.Flashcard.objects.exists())
        with self.assertRaises(pub.Conflict):
            self.approve(draft)
        draft.refresh_from_db()
        reopened = self.save("flashcard", self.card, draft)
        self.assertEqual((reopened.pk, reopened.status), (draft.pk, "draft"))
        self.publish(self.approve(reopened))
        self.assertEqual(m.Flashcard.objects.count(), 1)

    def test_empty_anchor_cross_topic_skill_and_unlicensed_source_are_rejected(self):
        from .publication import FIELDS
        anchor = model_to_dict(self.topic, fields=FIELDS["topic"])
        with self.assertRaises(ValidationError):
            self.approve(self.save("topic", anchor))
        other = m.Skill.objects.exclude(topic=self.topic).first()
        draft = self.save("flashcard", self.card | {"skill": other.pk})
        with self.assertRaises(ValidationError):
            self.approve(draft)
        source = {"rights": "licensed", "reference": "Страница 1"}
        edited = self.save("flashcard", self.card, draft, source_refs=[source])
        with self.assertRaises(ValidationError):
            self.approve(edited)
        self.assertFalse(m.ContentRevision.objects.exists())

    def test_publication_rechecks_approved_content_against_stored_digest(self):
        from . import publication as pub
        draft = self.approve(self.save("topic", self.lesson))
        # Simulate storage corruption outside the service on the disposable test database.
        m.ContentDraft._base_manager.filter(pk=draft.pk).update(source_refs=[{"rights": "own", "reference": "X"}])
        with self.assertRaises(pub.Conflict):
            self.publish(draft)
        self.assertFalse(m.Publication.objects.exists())

    def test_completed_attempt_is_read_only_including_deadline_and_answers(self):
        attempt = m.Attempt.objects.create(subject=self.topic.subject, topic=self.topic, mode="quiz",
                                           user=self.actor, title="Quiz", questions=[], finished_at=timezone.now())
        attempt.answers = {"1": ["B"]}
        with self.assertRaises(PermissionDenied):
            attempt.save(update_fields=["answers"])
        with self.assertRaises(PermissionDenied):
            m.Attempt.objects.filter(pk=attempt.pk).update(deadline=timezone.now())
        with self.assertRaises(PermissionDenied):
            m.Attempt.objects.filter(pk=attempt.pk).delete()
        with self.assertRaises(PermissionDenied):
            attempt.delete()

    def test_live_changes_and_bulk_shortcuts_are_blocked(self):
        self.topic.body = "Без проверки"
        with self.assertRaises(PermissionDenied):
            self.topic.save()
        with self.assertRaises(PermissionDenied):
            m.Topic.objects.filter(pk=self.topic.pk).update(body="Bypass")
        with self.assertRaises(PermissionDenied):
            m.Topic.objects.bulk_update([self.topic], ["body"])
        with self.assertRaises(PermissionDenied):
            m.Topic.objects.bulk_create([m.Topic(code="bypass")])

    def test_review_cas_noop_and_source_change(self):
        draft = self.save("topic", self.lesson)
        with self.assertRaises(ValidationError):
            self.save("topic", self.lesson)
        approved = self.approve(draft)
        with self.assertRaises(ValidationError):
            self.approve(draft)
        with self.assertRaises(ValidationError):
            self.save("topic", self.lesson, draft)
        with patch.object(m.ContentDraft, "save", side_effect=AssertionError("unexpected write")):
            noop = self.save("topic", dict(reversed(list(self.lesson.items()))), approved)
        self.assertEqual(noop.draft_revision, approved.draft_revision)
        changed = self.save("topic", self.lesson, approved, source_refs=[{"rights": "own", "reference": "B"}])
        self.assertFalse(changed.approved_hash)
        self.assertNotEqual(changed.payload_hash, approved.payload_hash)
        with self.assertRaises(ValidationError):
            self.publish(changed)
        edited = self.save("topic", self.lesson | {"body": "Иначе"}, self.approve(changed))
        self.assertEqual(edited.status, "draft")
        self.assertFalse(m.Topic.objects.filter(published=True).exists())
        with self.assertRaises(PermissionDenied):
            self.save("topic", self.lesson, edited, actor=User.objects.create_user("reader"))

    def test_release_is_complete_versioned_and_idempotent(self):
        release, topic, card, question = self.initial()
        self.assertEqual(release.curriculum.code, "2026")
        self.assertEqual((release.subject_id, release.author_id, release.locale), ("informatics", self.actor.pk, "ru"))
        self.assertEqual(release.items.count(), 3)
        self.assertEqual(m.ContentRevision.objects.count(), 3)
        for item in release.items.all():
            self.assertEqual(item.source_refs, self.refs)
            self.assertEqual(item.approved_hash, item.draft.payload_hash)
        with patch.object(m.Flashcard, "save", side_effect=AssertionError("unexpected write")):
            same = self.save("flashcard", self.card, card)
            self.assertEqual(same.status, "published")
            self.assertIsNone(self.publish(same))
        self.assertEqual(m.Publication.objects.count(), 1)
        self.assertEqual(m.Flashcard.objects.get().version, 1)
        edited = self.save("flashcard", self.card, card, source_refs=[{"rights": "own", "reference": "v2"}])
        self.publish(self.approve(edited))
        self.assertEqual(release.items.get(draft=card).source_refs, self.refs)
        self.assertEqual(m.Flashcard.objects.get().version, 1)
        with self.assertRaises(PermissionDenied):
            m.ContentRevision.objects.first().save()
        with self.assertRaises(PermissionDenied):
            release.items.all().delete()

    def test_invalid_approval_partial_set_and_failure_mid_write_roll_back(self):
        topic = self.approve(self.save("topic", self.lesson))
        card = self.save("flashcard", self.card, source_refs=[{"rights": "unknown"}])
        with self.assertRaises(ValidationError):
            self.approve(card)
        with self.assertRaises(ValidationError):
            self.publish(topic)
        with self.assertRaises(ValidationError):
            self.publish(topic, card)
        card = self.approve(self.save("flashcard", self.card, card))
        with patch.object(m.Flashcard, "save", side_effect=ValidationError("late failure")):
            with self.assertRaises(ValidationError):
                self.publish(topic, card)
        self.topic.refresh_from_db()
        self.assertEqual(self.topic.version, 0)
        self.assertFalse(m.ContentRevision.objects.exists())
        self.assertFalse(m.Publication.objects.exists())
        self.assertEqual(m.ContentDraft.objects.filter(status="approved").count(), 2)

    def test_partial_save_uses_persisted_values_and_stale_base_is_rejected(self):
        from .models import _publication_writes
        _, topic, _, _ = self.initial()
        draft = self.approve(self.save("topic", self.lesson | {"body": "pending"}, topic))
        self.topic.refresh_from_db()
        self.topic.body = "в памяти"
        self.topic.title = "saved"
        with _publication_writes():
            self.topic.save(update_fields=["title"])
        self.topic.refresh_from_db()
        rev = m.ContentRevision.objects.get(model="topic", version=2)
        self.assertEqual(rev.data, model_to_dict(self.topic))
        self.assertEqual(rev.data["body"], self.lesson["body"])
        with self.assertRaises(ValidationError):
            self.publish(draft)

    def test_editorial_card_keeps_history_replacement_starts_fresh(self):
        _, _, card, _ = self.initial()
        old_id = card.live_id
        m.Schedule.objects.create(card_id=old_id, user=self.actor, state={"x": 1}, due=timezone.now())
        m.Review.objects.create(card_id=old_id, user=self.actor, event="one", at=timezone.now(), rating=2)
        edited = self.approve(self.save("flashcard", self.card | {"front": "Исправление"}, card))
        self.publish(edited)
        edited.refresh_from_db()
        self.assertEqual(edited.live_id, old_id)
        self.assertEqual(m.Schedule.objects.get(card_id=old_id).state, {"x": 1})
        new = self.approve(self.save("flashcard", self.card | {"front": "Другое знание"}, edited,
                                     operation="replace", reason="Новый факт"))
        release = self.publish(new)
        new.refresh_from_db()
        self.assertNotEqual(old_id, new.live_id)
        self.assertFalse(m.Flashcard.objects.get(pk=old_id).published)
        self.assertEqual(m.Review.objects.get().card_id, old_id)
        self.assertFalse(m.Schedule.objects.filter(card_id=new.live_id).exists())
        self.assertEqual(release.items.get().archived_revision.object_id, old_id)

    def test_corrected_key_appends_audit_and_preserves_snapshot_and_answer(self):
        _, _, _, question = self.initial()
        obj = m.Question.objects.get()
        snapshot = assessment.snapshot(obj, False)
        data = dict(subject=self.topic.subject, topic=self.topic, mode="quiz", user=self.actor,
                    title="Quiz", questions=[snapshot], answers={str(obj.pk): ["B"]})
        attempt = m.Attempt.objects.create(**data, finished_at=timezone.now())
        open_attempt = m.Attempt.objects.create(**data)
        corrected = self.question | {"correct": ["B"], "explanation": "Новый разбор"}
        draft = self.save("question", corrected, question)
        with self.assertRaises(ValidationError):
            self.approve(draft)
        fix = self.approve(self.save("question", corrected, draft, operation="key", reason="Ошибка ключа"))
        self.publish(fix)
        attempt.refresh_from_db()
        self.assertEqual(attempt.questions, [snapshot])
        self.assertEqual(attempt.answers, data["answers"])
        audit = m.ResultCorrection.objects.get()
        self.assertEqual((audit.original_score, audit.adjusted_score), (0, 1))
        self.assertEqual(assessment.result(attempt)["score"], 1)
        self.assertEqual(assessment.result(attempt)["originalScore"], 0)
        self.assertEqual(assessment.play(open_attempt)["feedback"][str(obj.pk)]["correct"], ["A"])
        from .corrections import finalize
        finished = finalize(open_attempt, timezone.now())
        finalize(finished, timezone.now())
        self.assertEqual(m.ResultCorrection.objects.count(), 2)
        self.assertEqual(assessment.result(finished)["score"], 1)
        self.assertEqual(m.Question.objects.get().version, 2)
        fix.refresh_from_db()
        reverse = self.approve(self.save("question", self.question, fix, operation="key", reason="Сверка с автором"))
        self.publish(reverse)
        audit2 = attempt.corrections.order_by("pk").last()
        self.assertEqual((audit2.original_score, audit2.previous_score, audit2.adjusted_score), (0, 1, 0))
        self.assertEqual(assessment.result(attempt)["items"][0]["correct"], ["A"])
        self.assertEqual(assessment.result(attempt)["score"], 0)
        self.assertEqual(attempt.corrections.count(), 2)
