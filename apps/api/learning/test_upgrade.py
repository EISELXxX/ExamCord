"""Exercise C0 → C1 with synthetic identities before relying on an empty working catalog."""
from unittest import skipUnless

from django.contrib.auth.hashers import make_password
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase
from django.utils import timezone

from .views import session_tag
from .models import (Attempt, BetaAccess, ContentRevision, Flashcard, Review, Schedule, StudentTrack,
                     SubjectAccess, Topic)


@skipUnless(connection.vendor == "postgresql", "Требуется изолированная схема PostgreSQL")
class UpgradeTests(TestCase):
    def test_c0_logins_and_existing_activity_survive_without_guessing_metadata(self):
        # The search path and entire schema are rolled back with the test transaction.
        with connection.cursor() as cursor:
            cursor.execute("CREATE SCHEMA orbit_upgrade_test")
            cursor.execute("SET LOCAL search_path = orbit_upgrade_test")
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        before = [("learning", "0003_add_geo_bio_track"), ("auth", "0012_alter_user_first_name_max_length"),
                  ("sessions", "0001_initial")]
        executor = MigrationExecutor(connection)
        executor.migrate(before)
        old = executor.loader.project_state(before).apps
        users = old.get_model("auth", "User").objects
        old_login = "existing@example.test"
        password = "Fixture_2596#"
        owner = users.create(username=old_login, email=old_login, password=make_password(password))
        unavailable = users.create(username="no-login", password=make_password(None))
        beta_data = {}
        for char, track in zip("ABCD", ("infomat", "geo_bio", "chem_bio", "law_history")):
            beta = users.create(username=char, password=make_password(None))
            entry = old.get_model("learning", "BetaAccess").objects.create(
                user=beta, track=track, digest=BetaAccess.fingerprint(char * 20),
            )
            beta_data[char] = (entry.pk, beta.pk, entry.digest, track)

        def create(model_name, **values):
            return old.get_model("learning", model_name).objects.create(**values)

        topic = create("Topic", title="Системы счисления", section="C0", body="Old", version=4, published=True)
        rev = create("ContentRevision", object_id=topic.pk, model="topic", version=4, data={"body": "Old"})
        card = create("Flashcard", topic=topic, front="Q", back="A", published=True)
        now = timezone.now()
        review = create("Review", user=owner, card=card, rating=3, at=now, event="c0")
        schedule = create("Schedule", user=owner, card=card, due=now, state={"id": 42})
        create("TopicState", user=owner, topic=topic, read=True, saved=True)
        items = [{"id": 47, "kind": "single", "text": "C0", "context": "", "pairs": [],
                  "options": [{"id": "A", "text": "a"}, {"id": "B", "text": "b"}],
                  "correct": ["A"], "explanation": "Old"}]
        previous = create("Attempt", user=owner, topic=None, mode="exam", title="Exam",
                          questions=items, finished_at=now)
        playing = create("Attempt", user=owner, topic=topic, mode="quiz", title="C0",
                         questions=items, answers={"47": ["A"]})

        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())
        self.assertEqual(Topic.objects.get(pk=topic.pk).code, f"legacy-{topic.pk}")
        self.assertEqual(Topic.objects.get(pk=topic.pk).version, 4)
        saved = ContentRevision.objects.get(pk=rev.pk)
        self.assertEqual((saved.data, saved.locale, saved.curriculum_id), (rev.data, None, None))
        self.assertIsNone(Flashcard.objects.get(pk=card.pk).skill_id)
        self.assertEqual(Review.objects.get(pk=review.pk).at, now)
        self.assertEqual(Schedule.objects.get(pk=schedule.pk).state, {"id": 42})
        self.assertFalse(SubjectAccess.objects.filter(user_id=unavailable.pk).exists())
        self.assertEqual(StudentTrack.objects.get().user_id, owner.pk)
        self.assertEqual(set(SubjectAccess.objects.values_list("user_id", "source")),
                         {(owner.pk, "legacy"), (beta_data["A"][1], "legacy")})
        self.assertEqual(Attempt.objects.get(pk=playing.pk).questions, items)
        self.assertEqual(Attempt.objects.get(pk=previous.pk).subject_id, "informatics")

        def post(path, **data):
            response = self.client.post("/api/v1/" + path + "/", data, content_type="application/json",
                                        HTTP_X_ORBIT_SESSION=session_tag(self.client.session.session_key))
            self.assertEqual(response.status_code, 200)
            return response.json()

        profile = post("auth/login", email=old_login, password=password)
        self.assertEqual(profile["user"]["id"], owner.pk)
        self.assertEqual(profile["saved"], [topic.pk])
        self.assertEqual(profile["reviewed"], [card.pk])
        self.assertEqual(profile["history"][0]["id"], previous.pk)
        self.assertEqual(profile["active"]["answers"], {"47": ["A"]})
        self.assertEqual(post("attempts/finish", attemptId=playing.pk)["score"], 1)
        for char, (pk, uid, digest, track) in beta_data.items():
            post("auth/logout")
            self.assertEqual(BetaAccess.objects.get(pk=pk).digest, digest)
            data = post("auth/beta", code=char * 20)
            self.assertEqual((data["user"]["id"], data["user"]["track"]), (uid, track))
            self.assertEqual(bool(data["topics"]), track == "infomat")
