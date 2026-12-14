import io
import json
import stat
import tempfile
import zipfile
from pathlib import Path
from unittest.mock import patch

from django.core.exceptions import PermissionDenied, ValidationError
from django.test import TestCase, SimpleTestCase
from PIL import Image

from . import models as m, publication as pub
from .ingest import archive, pipeline, recognition
from .test_publication import ReleaseFixture


def image(color="white", fmt="PNG"):
    out = io.BytesIO()
    Image.new("RGB", (80, 50), color).save(out, format=fmt)
    return out.getvalue()


class Files:
    def setUp(self):
        super().setUp()
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.zip = self.root / "input.zip"
        self.enterContext(self.settings(INGEST_ROOT=self.root / "private"))

    def pack(self, pairs):
        with zipfile.ZipFile(self.zip, "w", zipfile.ZIP_DEFLATED) as z:
            for name, data in pairs:
                z.writestr(name, data)

    def scan(self, **kw):
        return archive.process(self.zip, manual=True, **kw)


class ArchiveTests(Files, SimpleTestCase):
    def test_refuses_paths_links_nested_and_collisions_before_decoding(self):
        link = zipfile.ZipInfo("link.png")
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        names = ["../bad.png", "C:/a.jpg", "//host/a.png", "x:bad.png", "a.zip", link,
                 "CON.png", "X.png", "x.PNG", "folder/../a.jpg", "foo//bar.jpg"]
        raw = zipfile.ZipInfo("safe.jpg")
        raw.orig_filename = "foo\\bar.jpg"
        self.assertTrue(archive.unsafe(raw, {archive.normalized(raw): 1}))
        self.pack([(name, image()) for name in names])
        report = self.scan()
        self.assertEqual(len(report["files"]), len(names))
        self.assertTrue(all(f["status"] == "rejected" for f in report["files"]))
        self.assertFalse((self.root.parent / "bad.png").exists())

    def test_limits_and_actual_format(self):
        self.pack([("x.png", b"0" * 10000)])
        with patch.object(archive, "MAX_TOTAL", 1000):
            self.assertFalse(self.scan()["ok"])
        self.pack([("photo.jpg", image()), ("broken.pdf", b"%PDF-bad"), ("valid.png", image())])
        rep = self.scan()
        self.assertEqual([f["status"] for f in rep["files"]], ["failed", "failed", "ready"])
        self.pack([("one.png", image()), ("two.png", image("red"))])
        with patch.object(archive, "MAX_PAGES", 1):
            self.assertFalse(self.scan()["ok"])

    def test_resume_dedup_and_natural_order(self):
        self.pack([("10.png", image("red")), ("2.png", image()), ("11.png", image())])
        with self.assertRaises(KeyboardInterrupt):
            self.scan(stop_after=1)
        rep = self.scan()
        self.assertEqual([f["name"] for f in rep["files"]], ["2.png", "10.png", "11.png"])
        self.assertTrue(rep["files"][0]["pages"][0]["cached"])
        self.assertEqual(rep["files"][2]["status"], "duplicate")
        self.assertTrue(rep["ok"])

    def test_pdf_quality_gate(self):
        self.assertTrue(recognition.use_text("Целое число переводится в двоичную систему счисления."))
        for garbage in ("", "??? ??? ???", "\ufffd" * 40, "x" * 100, "(cid:123)" * 30):
            self.assertFalse(recognition.use_text(garbage))

    def test_real_multipage_scanned_pdf(self):
        fp = io.BytesIO()
        Image.new("RGB", (160, 120), "white").save(fp, format="PDF", save_all=True,
            append_images=[Image.new("RGB", (120, 160), "white")])
        self.pack([("pages.pdf", fp.getvalue())])
        rep = self.scan()
        self.assertTrue(rep["ok"], rep)
        self.assertEqual([p["number"] for p in rep["files"][0]["pages"]], [1, 2])

    def test_forged_declared_size_and_crc_are_rejected(self):
        import struct
        self.pack([("raw.png", b"A" * 200000)])
        raw = bytearray(self.zip.read_bytes())
        struct.pack_into("<I", raw, raw.index(b"PK\x01\x02") + 24, 30)
        self.zip.write_bytes(raw)
        result = self.scan()
        self.assertFalse(result["ok"])
        self.assertIn("лимит", result["files"][0]["error"])

    def test_retry_only_transient_errors_and_pixel_bound(self):
        self.pack([("small.png", image())])
        real = archive.worker
        def flaky(*args):
            if mock.call_count == 1:
                raise TimeoutError()
            return real(*args)
        with patch.object(archive, "worker", side_effect=flaky) as mock:
            self.assertEqual(self.scan()["files"][0]["pages"][0]["attempts"], 2)
        with self.assertRaises(ValueError):
            recognition.check_size(10000, 10000)


class ImportTests(Files, ReleaseFixture, TestCase):
    def setUp(self):
        super().setUp()
        self.pack([("p.png", image())])
        self.report = self.scan()
        self.manifest = pipeline.template(self.report)
        self.doc = self.manifest["sources"][0]
        self.doc.update(rights="own", holder="Автор", title="Логика", edition="1")
        self.manifest["namespace"] = "course"
        self.manifest["items"] = [
            dict(entity_type=k, external_id=k, topic_code="logic", base_version=0, draft_revision=0,
                 payload={a: b for a, b in data.items() if a != "skill"},
                 skill_code=self.topic.skills.first().code if k != "topic" else "",
                 source_refs=[dict(document=self.doc["id"], page=1, bbox=[0, 0, 1, 1])])
            for k, data in [("topic", self.lesson), ("flashcard", self.card), ("question", self.question)]
        ]

    def run_import(self, dry=False):
        return pipeline.ingest(self.report, self.manifest, self.actor, dry=dry)

    def release(self):
        return self.publish(*(self.approve(d) for d in m.ContentDraft.objects.exclude(status="published")))

    def test_import_publish_noop_rename_new_photo_and_history(self):
        self.assertEqual(self.run_import(True)["created"], 3)
        self.assertFalse(m.SourceVersion.objects.exists())
        self.assertFalse(m.ContentDraft.objects.exists())
        self.assertEqual(m.ImportBatch.objects.count(), 0)
        self.assertEqual(self.run_import()["created"], 3)
        self.assertEqual(self.run_import()["unchanged"], 3)
        self.assertFalse(m.ContentRevision.objects.exists())
        first = self.release()
        question_id = m.Question.objects.get().pk
        old_ref = first.items.get(draft__entity_type="question").source_refs
        self.pack([("renamed.png", image())])
        self.report = self.scan()
        self.assertEqual(self.run_import()["unchanged"], 3)
        self.assertEqual(m.SourceVersion.objects.count(), 1)
        self.pack([("p.png", image("red"))])
        self.report = self.scan()
        self.doc["sha256"] = self.report["files"][0]["sha256"]
        with self.assertRaises(pub.Conflict):
            self.run_import()
        for item in self.manifest["items"]:
            item.update(base_version=1, draft_revision=3)
        self.assertEqual(self.run_import()["changed"], 3)
        self.assertEqual(m.SourceVersion.objects.count(), 2)
        second = self.release()
        self.assertEqual(first.items.get(draft__entity_type="question").source_refs, old_ref)
        self.assertNotEqual(second.items.get(draft__entity_type="question").source_refs, old_ref)
        self.assertEqual(m.Question.objects.get().pk, question_id)
        self.assertEqual(m.ContentRevision.objects.count(), 3)
        self.assertEqual(m.SourceLink.objects.count(), 6)
        with self.assertRaises(PermissionDenied):
            m.SourceVersion.objects.first().save()

    def test_cli_editor_preview_report_permissions_and_missing_original(self):
        from django.core.management import call_command
        from django.core.management.base import CommandError
        from django.contrib.auth.models import User
        self.actor.is_staff = False
        self.actor.save(update_fields=["is_staff"])
        email = "import@example.test"
        actor = User.objects.create_user(email, email, "example_password")
        call_command("appoint_editor", email=email, user_id=actor.pk, apply=True, stdout=io.StringIO())
        transport = self.root / "transport.json"
        transport.write_text(json.dumps(self.manifest), encoding="utf8")

        def cli(stage, *args):
            return call_command("ingest", stage, str(self.zip), "--manual", *args, stdout=io.StringIO())

        cli("inspect")
        cli("extract")
        cli("extract", "--topic", "logic")
        sample = Path(cli("report")).with_name("lesson.json")
        self.assertEqual(json.loads(sample.read_text(encoding="utf8"))["items"][0]["topic_code"], "logic")
        cli("dry-run", "--manifest", str(transport))
        self.assertFalse(m.ImportBatch.objects.exists())
        with self.assertRaises(CommandError):
            cli("import", "--editor", str(self.actor.pk), "--manifest", str(transport))
        actor.refresh_from_db()
        self.actor = actor
        cli("import", "--editor", str(actor.pk), "--manifest", str(transport))
        report = json.loads(Path(cli("report")).read_text(encoding="utf8"))
        self.assertEqual(report["plan"]["created"], 3)
        self.assertEqual(len(report["coverage"]), 13)
        self.assertEqual(m.ProcessingCost.objects.get().usd, 0)
        self.assertEqual(m.ImportTask.objects.get().page, m.SourcePage.objects.get())
        draft = m.ContentDraft.objects.get(entity_type="topic")
        root = "/admin/learning/contentdraft/"
        url = root + f"source/{m.SourcePage.objects.get().pk}/"
        self.assertEqual(self.client.get(url).status_code, 302)
        self.client.force_login(actor)
        self.assertContains(self.client.get(root + f"review/{draft.pk}/"), url)
        response = self.client.get(url)
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(response["Content-Type"], "image/png")
        self.assertTrue(b"".join(response.streaming_content).startswith(b"\x89PNG"))
        self.assertContains(self.client.get("/admin/learning/importbatch/"), "done")
        self.assertEqual(self.client.get("/admin/learning/importtask/?batch__id__exact=1").status_code, 200)
        drafts = [self.approve(d) for d in m.ContentDraft.objects.all()]
        original = self.root / "private" / "originals" / self.doc["sha256"]
        original.rename(self.root / "temporarily-missing")
        with self.assertRaises(ValidationError):
            self.publish(*drafts)
        self.assertFalse(m.ContentRevision.objects.exists())
        (self.root / "temporarily-missing").rename(original)
        self.publish(*drafts)
        cli("import", "--editor", str(actor.pk), "--manifest", str(transport))
        self.assertEqual(m.ContentRevision.objects.count(), 3)
        self.assertEqual(m.ImportBatch.objects.latest("pk").report["unchanged"], 3)
        self.client.force_login(m.BetaAccess.issue("Student", "infomat")[0].user)
        self.assertEqual(self.client.get(url).status_code, 302)
        topic = self.client.get("/api/v1/state/").json()["topics"][0]
        self.assertEqual((topic["body"], len(topic["cards"]), topic["quizCount"]), ("Проверенный текст", 1, 0))
        with m._publication_writes():
            for index in range(4):
                data = self.question.copy()
                data.pop("skill")
                data.update(text=f"Quiz {index}", family=f"extra-{index}")
                m.Question.objects.create(topic=self.topic, skill_id=self.skill, **data)
        self.client.defaults["HTTP_X_ORBIT_SESSION"] = self.client.get("/api/v1/state/").json()["user"]["session"]
        attempt = self.client.post("/api/v1/attempts/start/", {"topicId": self.topic.pk, "mode": "quiz"},
                                   content_type="application/json").json()
        self.assertEqual(attempt["questions"][0]["text"], "Пример")
        self.assertNotIn("correct", attempt["questions"][0])
        self.client.post("/api/v1/attempts/answer/", {"attemptId": attempt["id"], "answer": ["A"],
                         "questionId": attempt["questions"][0]["id"]}, content_type="application/json")
        result = self.client.post("/api/v1/attempts/finish/", {"attemptId": attempt["id"]},
                                  content_type="application/json").json()
        self.assertEqual(result["score"], 1)
        self.pack([("../bad.png", image()), ("ok.png", image())])
        with self.assertRaises(CommandError):
            cli("import", "--editor", str(actor.pk), "--manifest", str(transport))
        self.assertEqual(m.ImportBatch.objects.get(status="failed").tasks.count(), 2)

    def test_changed_text_creates_a_new_draft_for_original_question(self):
        self.run_import()
        self.release()
        existing = m.Question.objects.get()
        item = self.manifest["items"][-1]
        item.update(draft_revision=3, base_version=1)
        item["payload"]["text"] = "Исправлено"
        self.assertEqual(self.run_import()["changed"], 1)
        self.assertEqual(m.Question.objects.get().text, "Пример")
        self.release()
        self.assertEqual(m.Question.objects.get().pk, existing.pk)
        self.assertEqual(m.Question.objects.get().version, 2)
        self.assertEqual(self.run_import()["unchanged"], 3)

    def test_benchmark_counts_and_missing_classes(self):
        from .ingest.benchmark import evaluate
        f = self.report["files"][0]
        f["pages"][0].update(text="Слово", engine="tesseract")
        truth = [{"sha256": f["sha256"], "page": 1, "class": "ru", "text": "Слова",
                  "minutes": .25, "critical_errors": 1, "critical_total": 3}]
        result = evaluate(self.report, truth)
        self.assertFalse(result["complete"])
        self.assertEqual(result["total"]["cer"], .2)
        self.assertEqual(result["groups"]["kk"]["status"], "unverified")

    def test_benchmark_requires_real_ocr_and_observed_time(self):
        from .ingest.benchmark import evaluate, performance
        file = self.report["files"][0]
        page = file["pages"][0]
        row = {"sha256": file["sha256"], "page": 1, "class": "code", "text": "x"}
        page.update(engine="pdf")
        with self.assertRaises(ValueError):
            evaluate(self.report, [row])
        page.update(engine="tesseract", text="x", review=False)
        self.assertEqual(performance({"files": [file, file]})["pages"], 1)
        for value in (0, True, -1):
            with self.assertRaises(ValueError):
                evaluate(self.report, [dict(row, minutes=value)])
        self.assertIsNone(evaluate(self.report, [row])["total"]["minutes"])

    def test_manual_conflict_rolls_back_whole_batch(self):
        self.run_import()
        draft = m.ContentDraft.objects.get(entity_type="question")
        self.save("question", self.question | {"text": "Вручную"}, draft, namespace="course",
                  source_refs=draft.source_refs)
        self.manifest["items"][0]["payload"]["title"] = "Иное"
        self.manifest["items"][0]["draft_revision"] = 1
        self.manifest["items"][2]["draft_revision"] = 2
        with self.assertRaises(pub.Conflict):
            self.run_import()
        self.assertEqual(m.ContentDraft.objects.get(entity_type="topic").payload["title"], "Логика")
        draft.refresh_from_db()
        self.assertEqual(draft.payload["text"], "Вручную")

    def test_missing_rights_bad_box_schema_and_non_editor(self):
        with self.assertRaises(PermissionDenied):
            pipeline.ingest(self.report, self.manifest, m.BetaAccess.issue("Demo", "infomat")[0].user, dry=False)
        self.doc["rights"] = "unknown"
        with self.assertRaises(ValidationError):
            self.run_import()
        self.doc["rights"] = "own"
        self.manifest["items"][0]["source_refs"][0]["bbox"] = [0, 0, 2, 3]
        with self.assertRaises(ValidationError):
            self.run_import()
        self.assertFalse(m.SourceVersion.objects.exists())
