"""A manifest is transport, never a replacement for the reviewed database rows."""
import json
import math
from pathlib import Path

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from jsonschema import Draft202012Validator

from .. import models as m, publication as pub
from ..lesson import lesson_data
from .archive import digest

SCHEMA = json.loads(Path(__file__).with_name("manifest.schema.json").read_text(encoding="utf8"))


def template(report):
    sources = [dict(id="page-" + f["sha256"][:16], sha256=f["sha256"], title="Документ " + f["sha256"][:12],
                    edition="1", holder="", rights="unknown", permission="", cloud_allowed=False)
               for f in report["files"] if f["status"] == "ready"]
    return dict(schema_version=1, namespace="course", locale="ru", subject_code="informatics",
                curriculum_code="2026", sources=sources, items=[])


def require(value, message):
    if not value:
        raise ValidationError(message)


def box_valid(box):
    return (isinstance(box, list) and len(box) == 4 and
            all(type(v) in (int, float) and math.isfinite(v) for v in box)
            and 0 <= box[0] < box[2] <= 1 and 0 <= box[1] < box[3] <= 1)


def reference(source, page, box):
    return dict(version=source["fingerprint"], sha256=source["sha256"], page=page["number"],
                bbox=box, transform={k: v for k, v in page["transform"].items() if k != "ocr_crop"}, rights=source["rights"],
                reference=source["title"], permission=source["permission"])


def page_for(ref):
    require(isinstance(ref.get("version"), str) and type(ref.get("page")) is int and
            1 <= ref["page"] <= 100 and box_valid(ref.get("bbox")), "Некорректная область источника.")
    page = m.SourcePage.objects.select_related("version").filter(
        version__fingerprint=ref["version"], number=ref["page"]).first()
    require(page and box_valid(ref["bbox"]), "Не найдена область источника.")
    expected = reference(vars(page.version), vars(page), ref["bbox"])
    require(ref == expected, "Источник или его права изменились.")
    return page


def check_origins(draft, item=None):
    for pos, ref in enumerate(draft.source_refs):
        if "version" not in ref:
            continue
        page = page_for(ref)
        for folder, sha in [("originals", page.version.sha256), ("previews", page.preview_sha256)]:
            path = settings.INGEST_ROOT / folder / sha
            require(path.is_file() and digest(path) == sha, "Отсутствует или изменён файл источника.")
        if item:
            m.SourceLink.objects.create(item=item, page=page, bbox=ref["bbox"], position=pos)


def prepare_sources(manifest, report):
    error = next(Draft202012Validator(SCHEMA).iter_errors(manifest), None)
    if error:
        raise ValidationError(f"Проверьте {error.json_path} по manifest.schema.json ({error.validator}).")
    require(report["ok"], "Есть отклонённые файлы.")
    require(manifest["namespace"] != "manual", "Выберите отдельное пространство импорта.")
    files = {f["sha256"]: f for f in report["files"] if f["status"] == "ready"}
    sources = {}
    for row in manifest["sources"]:
        sha = row["sha256"]
        require(sha in files and row["id"] not in sources, "Сверьте идентификаторы и SHA-256 файлов.")
        require(all(row[k].strip() for k in ("title", "holder", "edition")), "Заполните сведения об издании.")
        require(row["rights"] == "own" or row["permission"].strip(), "Нужно основание для использования.")
        signature = pub._digest([manifest["namespace"], row])
        sources[row["id"]] = dict(row, fingerprint=signature, pages=files[sha]["pages"])
    require(set(files) == {s["sha256"] for s in sources.values()}, "Опишите все файлы в манифесте.")
    return sources


def content_hash(draft):
    return pub._digest([draft.payload, draft.source_refs, draft.operation, draft.reason])


def prepare_item(manifest, data, sources, seen):
    kind = data["entity_type"]
    identity = dict(namespace=manifest["namespace"], entity_type=kind,
                    external_id=data["external_id"], locale=manifest["locale"])
    key = (kind, data["external_id"])
    require(key not in seen, "Повторный ключ материала.")
    seen.add(key)
    unit = m.CurriculumUnit.objects.select_related("topic").filter(
        version__subject_id=manifest["subject_code"], version__code=manifest["curriculum_code"],
        version__status="active", topic__code=data["topic_code"]).first()
    require(unit, "Проверьте предмет, версию программы и тему.")
    topic = unit.topic
    payload = data["payload"].copy()
    require("[Требуется ручная расшифровка]" not in payload.get("body", ""),
            "Расшифруйте пропущенные страницы конспекта.")
    if kind != "topic":
        skill = topic.skills.filter(code=data["skill_code"]).first()
        require(skill, "Неизвестный навык выбранной темы.")
        payload["skill"] = skill.pk
    else:
        require(not data["skill_code"], "Конспект привязывается к теме.")
        lesson_data(payload.get("body", ""))
    refs = []
    for block in data["source_refs"]:
        source = sources.get(block["document"])
        n = block["page"]
        require(source and type(n) is int and 1 <= n <= len(source["pages"]) and box_valid(block["bbox"]),
                "Проверьте документ, страницу и область.")
        refs.append(reference(source, source["pages"][n-1], block["bbox"]))
    draft = m.ContentDraft.objects.select_for_update().filter(**identity).first()
    live_id = topic.pk if kind == "topic" else draft.live_id if draft else None
    if live_id and m.ContentDraft.objects.filter(entity_type=kind, live_id=live_id).exclude(**identity).exists():
        raise pub.Conflict()
    candidate = m.ContentDraft(**identity, topic=topic, curriculum_id=unit.version_id, live_id=live_id,
                               base_version=data["base_version"], payload=payload, source_refs=refs,
                               operation=data.get("operation", "edit"), reason=data.get("reason", "").strip())
    candidate.payload_hash = pub.fingerprint(candidate)
    current = (draft.base_version, draft.draft_revision) if draft else (topic.version if kind == "topic" else 0, 0)
    diff = sorted(k for k in payload if not draft or draft.payload.get(k) != payload[k])
    info = dict(**identity, topic=topic.code, fields=diff, sources_changed=not draft or refs != draft.source_refs,
                base_version=current[0], draft_revision=current[1])
    if draft:
        last = draft.imports.order_by("-pk").first()
        if (not last or last.payload_hash != content_hash(draft) or draft.topic_id != topic.pk
                or draft.curriculum_id != unit.version_id or draft.status == "withdrawn"):
            raise pub.Conflict()
        pub._live(topic, kind, draft.live_id, draft.base_version)
        if content_hash(candidate) == last.payload_hash:
            return info | {"action": "unchanged"}, None
        if draft.status == "published" and not diff and refs == draft.source_refs:
            raise pub.Conflict()
    if current != (data["base_version"], data["draft_revision"]):
        raise pub.Conflict()
    pub._prepare(topic, unit.version_id, candidate)
    params = dict(**identity, topic_id=topic.pk, live_id=live_id, payload=payload, source_refs=refs,
                  expected=current[1], base_version=current[0], operation=candidate.operation, reason=candidate.reason)
    return info | {"action": "changed" if draft else "created"}, params


def record_files(batch, report, sources, namespace):
    pages = {}
    for key, source in sources.items():
        doc, _ = m.SourceDocument.objects.get_or_create(namespace=namespace, external_id=key)
        values = {k: source[k] for k in ("title", "holder", "edition", "rights", "permission", "sha256", "cloud_allowed")}
        version, _ = m.SourceVersion.objects.get_or_create(document=doc, fingerprint=source["fingerprint"], defaults=values)
        for p in source["pages"]:
            page, _ = m.SourcePage.objects.get_or_create(version=version, number=p["number"],
                defaults={"transform": {k: v for k, v in p["transform"].items() if k != "ocr_crop"},
                          "preview_sha256": p["preview_sha256"]})
            pages[version.sha256, page.number] = page
    for f in report["files"]:
        for p in f["pages"] or [{}]:
            sha = f.get("sha256", "")
            task = m.ImportTask.objects.create(batch=batch, filename=f["name"], sha256=sha, status=f["status"],
                page=pages.get((sha, p.get("number"))), details=p or {"error": f["error"]})
            if p:
                m.ProcessingCost.objects.create(task=task, engine=p["engine"], attempts=p["attempts"],
                                               elapsed_ms=0 if p["cached"] else p["elapsed_ms"])


def failed_batch(batch, report, message, conflict=False):
    with transaction.atomic(), m._publication_writes():
        record_files(batch, report, {}, "")
        batch.status = "conflict" if conflict else "failed"
        batch.report = {"error": message}
        batch.save()


def ingest(report, manifest, actor, *, dry, batch=None):
    if not dry:
        pub._check(actor)
    try:
        with transaction.atomic(), m._publication_writes():
            sources = prepare_sources(manifest, report)
            seen, plan = set(), []
            # Serialize in the same topic-first order as the editor.
            codes = {d["topic_code"] for d in manifest["items"]}
            if not dry:
                list(m.Topic.objects.select_for_update().filter(subject_id=manifest["subject_code"],
                     code__in=codes).order_by("pk").values_list("pk", flat=True))
            for row in manifest["items"]:
                try:
                    plan.append(prepare_item(manifest, row, sources, seen))
                except pub.Conflict as error:
                    current = m.ContentDraft.objects.filter(namespace=manifest["namespace"], locale=manifest["locale"],
                        entity_type=row["entity_type"], external_id=row["external_id"]).first()
                    report["conflict"] = dict(entity_type=row["entity_type"], external_id=row["external_id"],
                        incoming=row, current=dict(base_version=current.base_version,
                        draft_revision=current.draft_revision, payload=current.payload,
                        source_refs=current.source_refs) if current else None)
                    error.message = f"{row['entity_type']} / {row['external_id']} — " + pub.STALE
                    raise
            summary = {key: sum(info["action"] == key for info, _ in plan)
                       for key in ("changed", "created", "unchanged")}
            summary["items"] = [info for info, _ in plan]
            if dry:
                return summary
            if batch is None:
                batch = m.ImportBatch.objects.create(input_sha256=report["input_sha256"],
                    processor=report["processor"], actor=actor, status="running")
            record_files(batch, report, sources, manifest["namespace"])
            for info, params in plan:
                if params:
                    draft = pub.save_draft(actor=actor, **params)
                    m.ImportRecord.objects.create(batch=batch, draft=draft, draft_revision=draft.draft_revision,
                        input_sha256=report["input_sha256"], payload_hash=content_hash(draft))
                    info.update(draft_revision=draft.draft_revision, draft=draft.pk)
            batch.status = "done"
            batch.report = summary
            batch.save()
            return summary | {"batch": batch.pk}
    except ValidationError as exc:
        if batch:
            failed_batch(batch, report, " · ".join(exc.messages), isinstance(exc, pub.Conflict))
        raise
