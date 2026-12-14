"""Local-only ENTcord ZIP workflow. Never publishes or grants roles."""
import json
import zipfile
from pathlib import Path

from django.conf import settings
from django.core.exceptions import PermissionDenied, ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.forms.models import model_to_dict

from learning import models as m, publication as pub
from learning.ingest import archive, benchmark, pipeline, recognition


def unique_keys(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Повторный ключ JSON")
    return data


def read(path):
    if path.stat().st_size > 16_000_000:
        raise ValueError("JSON больше 16 МБ")
    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_keys,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("Недопустимое число")))


def describe(report, manifest):
    codes = {item["topic_code"] for item in manifest["items"]}
    units = m.CurriculumUnit.objects.filter(version__subject_id=manifest["subject_code"],
        version__code=manifest["curriculum_code"], required=True).select_related("topic")
    report["coverage"] = [dict(code=u.topic.code, title=u.topic.title, included=u.topic.code in codes,
        published=u.topic.published, base_version=u.topic.version,
        skills=list(u.topic.skills.values_list("code", flat=True))) for u in units]
    report["current"] = list(m.ContentDraft.objects.filter(namespace=manifest["namespace"]).values(
        "entity_type", "external_id", "draft_revision", "base_version", "status", "pk"))


def lesson(report, manifest, code):
    topic = m.Topic.objects.filter(code=code, subject_id=manifest["subject_code"],
                                   units__version__status="active", skills__isnull=False).first()
    if not topic:
        raise ValueError("Тема не связана с навыками действующей программы.")
    refs, parts = [], []
    docs = {s["sha256"]: s["id"] for s in manifest["sources"]}
    for file in report["files"]:
        for page in file["pages"]:
            refs.append(dict(document=docs[file["sha256"]], page=page["number"], bbox=[0, 0, 1, 1]))
            parts.append(page["text"] or "[Требуется ручная расшифровка]")
    payload = model_to_dict(topic, fields=pub.FIELDS["topic"])
    payload.update(body="\n\n".join(parts), published=True)
    manifest["items"].append(dict(entity_type="topic", external_id=topic.code, topic_code=topic.code,
        skill_code="", base_version=topic.version, draft_revision=0, payload=payload, source_refs=refs))


class Command(BaseCommand):
    help = "Локальный ZIP → распознавание → проверка → черновики. Без публикации."

    def add_arguments(self, parser):
        parser.add_argument("stage", choices=["setup", "inspect", "extract", "dry-run", "import", "report", "benchmark"])
        parser.add_argument("zip", nargs="?", type=Path)
        parser.add_argument("--manual", action="store_true", help="Без OCR, с ручной транскрипцией")
        parser.add_argument("--manifest", type=Path, help="Манифест подготовленного комплекта")
        parser.add_argument("--editor", type=int, help="ID назначенного почтового редактора")
        parser.add_argument("--truth", type=Path, help="Эталон для проверки OCR")
        parser.add_argument("--topic", help="При extract собрать предложение конспекта одной темы")

    def handle(self, stage, zip, manual, manifest, editor, truth, **options):
        if connection.vendor != "postgresql" or connection.settings_dict["HOST"] not in ("localhost", "127.0.0.1", "::1"):
            raise CommandError("Требуется локальная PostgreSQL.")
        root = settings.INGEST_ROOT
        if stage == "setup":
            try:
                recognition.languages(root / "tessdata", install=True)
                import tesserocr
                with tesserocr.PyTessBaseAPI(path=str(root / "tessdata"), lang="rus+kaz+eng") as engine:
                    return "Tesseract · " + ", ".join(engine.GetLoadedLanguages())
            except (ImportError, OSError, RuntimeError, ValueError) as exc:
                raise CommandError(str(exc)) from exc
        if not zip or not zip.is_file() or zip.stat().st_size > archive.MAX_ZIP:
            raise CommandError("Укажите ZIP до 2 ГБ.")
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_try_advisory_lock(71633003)")
            if not cursor.fetchone()[0]:
                raise CommandError("Другая загрузка ENTcord ещё выполняется.")
        try:
            return self.execute_stage(stage, zip, manual, manifest, editor, truth, options.get("topic"))
        finally:
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_unlock(71633003)")

    def execute_stage(self, stage, path, manual, manifest, editor, truth, topic):
        signature = archive.digest(path)
        output = settings.INGEST_ROOT / "reports" / signature
        target = output / "report.json"
        if stage == "report":
            if not target.exists():
                target = output / "inspect.json"
            if not target.exists():
                raise CommandError("Сначала выполните inspect или extract.")
            return str(target)
        if stage == "inspect":
            target = output / "inspect.json"
        actor = batch = None
        if stage == "import":
            setup = m.LocalSetup.objects.select_related("owner").filter(pk=1, owner_id=editor).first()
            if not setup or not pub.is_editor(setup.owner):
                raise CommandError("Укажите --editor с ID назначенного редактора.")
            actor = setup.owner
            # Holding the single-writer advisory lock means any prior running job
            # lost its process. Its completed page cache survives the interruption.
            m.ImportBatch.objects.filter(status="running").update(status="interrupted")
            batch = m.ImportBatch.objects.create(actor=actor, status="running", input_sha256=signature,
                processor=archive.PROCESSOR + ("-manual" if manual else "-ocr"))
        report = {"input_sha256": signature, "files": [], "ok": False}
        try:
            report = archive.process(path, manual=manual, inspect=stage == "inspect", progress=report)
            if signature != report["input_sha256"] or archive.digest(path) != signature:
                raise ValueError("Архив изменился во время обработки.")
            report["stage"] = stage
            if stage == "inspect":
                if not report["ok"]:
                    raise ValueError("Проверьте содержимое архива.")
                return f"Проверено записей: {len(report['files'])} · {target}"
            if not report["ok"]:
                raise ValueError("Есть необработанные файлы.")
            draft = output / "manifest.json"
            report["ocr_performance"] = benchmark.performance(report)
            if stage == "extract" and report["ocr_performance"]["pages"]:
                benchmark.review_sheet(report, output / "review.html")
            if topic:
                if stage != "extract":
                    raise ValueError("--topic применяется при extract.")
                draft = output / "lesson.json"
            if not draft.exists() and stage == "extract":
                proposal = pipeline.template(report)
                if topic:
                    lesson(report, proposal, topic)
                archive.write_json(draft, proposal)
            report["manifest"] = str(manifest or draft)
            if stage == "benchmark":
                if not truth:
                    raise ValueError("Укажите --truth с эталонными текстами.")
                report["benchmark"] = benchmark.evaluate(report, read(truth))
                archive.write_json(output / "benchmark.json", report["benchmark"])
            if stage in ("import", "dry-run"):
                if not manifest and not draft.is_file():
                    raise ValueError("Выполните extract или укажите --manifest.")
                data = read(manifest or draft)
                pipeline.prepare_sources(data, report)
                describe(report, data)
                if stage == "dry-run":
                    report["plan"] = pipeline.ingest(report, data, None, dry=True)
                else:
                    report["plan"] = pipeline.ingest(report, data, actor, dry=False, batch=batch)
                    describe(report, data)
            else:
                describe(report, read(draft) if topic else pipeline.template(report))
            plan = report.get("plan", {})
            return (f"Страниц {report['pages']} · требуют внимания {report['review']} · "
                    f"новых {plan.get('created', 0)} · изменённых {plan.get('changed', 0)} · "
                    f"без правок {plan.get('unchanged', 0)} · API $0\n{target}\n{manifest or draft}")
        except (OSError, KeyError, TypeError, AttributeError, ValueError, RecursionError, ValidationError,
                PermissionDenied, zipfile.BadZipFile, KeyboardInterrupt) as error:
            report["ok"] = False
            report["error"] = ("Загрузка прервана" if isinstance(error, KeyboardInterrupt) else
                               " · ".join(error.messages) if isinstance(error, ValidationError) else str(error))
            if batch and batch.status == "running":
                pipeline.failed_batch(batch, report, report["error"])
            raise CommandError(f"{report['error']} · {target}") from error
        finally:
            archive.write_json(target, report)
