"""The single editorial write path. Lock a topic before touching its drafts or live rows."""
import hashlib
import json
import re
from copy import deepcopy

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import IntegrityError, transaction
from django.forms.models import model_to_dict
from django.utils import timezone

from .lesson import lesson_data

from .models import (ContentDraft, ContentRevision, CurriculumUnit, Flashcard,
                     Publication, PublicationItem, Question, Topic, _publication_writes)


MODELS = {"topic": Topic, "flashcard": Flashcard, "question": Question}
FIELDS = {
    "topic": ("title", "section", "position", "description", "body", "published"),
    "flashcard": ("skill", "front", "back", "published"),
    "question": ("skill", "mode", "kind", "family", "difficulty", "text", "context",
                 "options", "pairs", "correct", "explanation", "published"),
}
PENDING = ("draft", "approved")
STALE = "Редакция изменилась. Обновите страницу и сверьте изменения."


class Conflict(ValidationError):
    def __init__(self):
        super().__init__(STALE)


def is_editor(user):
    return (user.is_active and user.is_staff and not hasattr(user, "beta_access") and
            user.has_perms([f"learning.{action}_{kind}" for kind in MODELS for action in ("add", "change")]))


def _check(actor):
    if not is_editor(actor):
        raise PermissionDenied


def _digest(value):
    try:
        raw = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()
    except (TypeError, ValueError) as exc:
        raise ValidationError("Материал должен быть корректным JSON.") from exc


def fingerprint(draft):
    return _digest({key: getattr(draft, key) for key in (
        "namespace", "entity_type", "external_id", "locale", "topic_id", "curriculum_id",
        "live_id", "base_version", "payload", "source_refs", "operation", "reason",
    )})


def _lock_topic(pk):
    topic = Topic.objects.select_for_update().filter(pk=pk).first()
    if not topic:
        raise Conflict()
    unit = CurriculumUnit.objects.select_for_update().filter(
        topic=topic, version__subject_id=topic.subject_id, version__status="active").first()
    if not unit:
        raise ValidationError("Для выпуска свяжите тему с действующей программой.")
    return topic, unit.version_id


def _live(topic, kind, pk, version):
    if kind == "topic":
        obj = topic if topic.pk == pk else None
    elif pk is None:
        if version != 0:
            raise Conflict()
        return None
    else:
        obj = MODELS[kind].objects.select_for_update().filter(pk=pk, topic=topic).first()
    if not obj or obj.version != version:
        raise Conflict()
    if kind == "flashcard" and PublicationItem.objects.filter(archived_revision__object_id=pk).exists():
        raise ValidationError("Эта карточка заменена и хранится только для истории.")
    return obj


def _check_refs(refs):
    if not refs:
        raise ValidationError("Укажите происхождение материала и основание для публикации.")
    for ref in refs:
        if not isinstance(ref, dict) or ref.get("rights") not in ("own", "licensed", "open"):
            raise ValidationError("Публикуйте только собственный материал или материал с разрешением.")
        if not isinstance(ref.get("reference"), str) or not ref["reference"].strip():
            raise ValidationError("Опишите источник материала.")
        if ref["rights"] != "own" and not (isinstance(ref.get("permission"), str) and ref["permission"].strip()):
            raise ValidationError("Укажите лицензию или реквизиты разрешения.")
        if "sha256" in ref and not re.fullmatch("[a-f0-9]{64}", str(ref["sha256"])):
            raise ValidationError("Неверная контрольная сумма источника.")


def _check_shape(kind, data):
    if not isinstance(data, dict) or set(data) != set(FIELDS[kind]):
        raise ValidationError("Проверьте состав полей материала.")
    for key, value in data.items():
        if key == "published":
            valid = type(value) is bool
        elif key in ("position", "skill"):
            valid = (type(value) is int and 0 <= value < 2**63) or (key == "skill" and value is None)
        elif key in ("options", "pairs", "correct"):
            valid = isinstance(value, list)
        else:
            valid = isinstance(value, str)
        if not valid:
            raise ValidationError(f"Неверный формат поля {key}.")


def _clear_approval(draft):
    draft.approved_hash = ""
    draft.approved_at = draft.approved_by = None


@transaction.atomic
def save_draft(*, actor, topic_id, entity_type, external_id, base_version, expected, payload,
               source_refs, live_id=None, namespace="manual", locale="ru", operation="edit", reason=""):
    """expected=0 reserves a stable identity. Later saves require the displayed draft revision."""
    _check(actor)
    if (locale != "ru" or not isinstance(entity_type, str) or entity_type not in MODELS
            or not isinstance(operation, str) or operation not in dict(ContentDraft.OPERATIONS)
            or not isinstance(namespace, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", namespace)
            or not isinstance(external_id, str) or not 1 <= len(external_id.strip()) <= 160
            or not isinstance(source_refs, list) or not isinstance(reason, str)):
        raise ValidationError("Проверьте язык, идентификатор и источники черновика.")
    _check_shape(entity_type, payload)
    topic, curriculum = _lock_topic(topic_id)
    identity = dict(namespace=namespace, entity_type=entity_type, external_id=external_id.strip(), locale=locale)
    draft = ContentDraft.objects.select_for_update().filter(**identity).first()
    if draft:
        if (draft.topic_id, draft.live_id, draft.draft_revision, draft.base_version) != (
                topic_id, live_id, expected, base_version):
            raise Conflict()
        if draft.imports.exists() and source_refs != draft.source_refs:
            from .ingest.pipeline import content_hash
            if (not all(isinstance(ref, dict) and "version" in ref for ref in source_refs)
                    or not source_refs or draft.imports.latest("pk").payload_hash != content_hash(draft)):
                raise ValidationError("Проверьте происхождение и ручные правки импортированного материала.")
    elif expected != 0:
        raise Conflict()
    _live(topic, entity_type, live_id, base_version)
    if not draft:
        draft = ContentDraft(**identity, topic=topic, live_id=live_id, base_version=base_version)
    elif (draft.status != "withdrawn" and draft.curriculum_id == curriculum and
          _digest([draft.payload, draft.source_refs]) == _digest([payload, source_refs]) and
          (draft.status == "published" or (draft.operation, draft.reason) == (operation, reason.strip()))):
        return draft
    else:
        draft.draft_revision += 1
    draft.curriculum_id = curriculum
    draft.payload, draft.source_refs = payload, source_refs
    draft.operation, draft.reason = operation, reason.strip()
    draft.edited_by = actor
    draft.status = "draft"
    _clear_approval(draft)
    draft.payload_hash = fingerprint(draft)
    try:
        with _publication_writes():
            draft.save()
    except IntegrityError as error:
        raise Conflict() from error
    return draft


def _prepare(topic, program_id, draft):
    kind, data = draft.entity_type, draft.payload
    if draft.curriculum_id != program_id or draft.locale != "ru" or fingerprint(draft) != draft.payload_hash:
        raise Conflict()
    _check_shape(kind, data)
    _check_refs(draft.source_refs)
    live = _live(topic, kind, draft.live_id, draft.base_version)
    if draft.operation != "edit" and (not live or not draft.reason):
        raise ValidationError("Укажите причину исправления существующего материала.")
    replace = draft.operation == "replace"
    if replace and (kind != "flashcard" or not data["published"] or not live.published):
        raise ValidationError("Заменить можно только действующую карточку на новую опубликованную.")
    if kind == "flashcard" and live and live.skill_id != data["skill"] and not replace:
        raise ValidationError("Смена навыка требует новой карточки. Выберите «Новое знание».")
    key_changed = kind == "question" and live is not None and data["correct"] != live.correct
    if key_changed != (draft.operation == "key"):
        raise ValidationError("При смене ключа выберите «Исправление ключа» и укажите причину.")
    if key_changed:
        before = model_to_dict(live, fields=FIELDS[kind])
        if any(data[k] != before[k] for k in data if k not in ("correct", "explanation")):
            raise ValidationError("Исправляйте ключ и объяснение отдельно от остальных правок.")
    if (not live or not live.version) and not data["published"]:
        raise ValidationError("Новый материал должен быть отмечен для показа ученику.")
    obj = deepcopy(live) if live and not replace else MODELS[kind](topic=topic)
    for key, value in data.items():
        if key == "skill":
            if not topic.skills.filter(pk=value, subject_id=topic.subject_id).exists():
                raise ValidationError("Укажите навык выбранной темы.")
            obj.skill_id = value
        else:
            setattr(obj, key, deepcopy(value))
        if key in ("front", "back", "title", "section", "text", "explanation", "family") and not value.strip():
            raise ValidationError(f"Заполните поле {key}.")
    obj.full_clean()
    if kind == "topic" and obj.published:
        lesson_data(obj.body)
    if _digest(model_to_dict(obj, fields=FIELDS[kind])) != _digest(data):
        raise ValidationError("После проверки данные отличаются от черновика.")
    return obj, live if replace else None


def _locked(pk, expected):
    topic_id = ContentDraft.objects.filter(pk=pk).values_list("topic_id", flat=True).first()
    topic, program = _lock_topic(topic_id)
    draft = ContentDraft.objects.select_for_update().get(pk=pk)
    if draft.draft_revision != expected or draft.status not in PENDING:
        raise Conflict()
    return topic, program, draft


@transaction.atomic
def approve(pk, expected, digest, *, actor):
    from .ingest.pipeline import check_origins
    _check(actor)
    topic, program, draft = _locked(pk, expected)
    if draft.status != "draft" or draft.payload_hash != digest:
        raise Conflict()
    _prepare(topic, program, draft)
    check_origins(draft)
    draft.status, draft.approved_hash = "approved", digest
    draft.approved_by, draft.approved_at = actor, timezone.now()
    draft.draft_revision += 1
    with _publication_writes():
        draft.save()
    return draft


@transaction.atomic
def withdraw(pk, expected, *, actor):
    _check(actor)
    _, _, draft = _locked(pk, expected)
    draft.status, draft.edited_by = "withdrawn", actor
    draft.draft_revision += 1
    _clear_approval(draft)
    with _publication_writes():
        draft.save()


def _write(obj):
    if obj.pk is None or not obj.version or model_to_dict(type(obj).objects.get(pk=obj.pk)) != model_to_dict(obj):
        obj.save()
    return ContentRevision.objects.get(model=obj._meta.model_name, object_id=obj.pk, version=obj.version)


@transaction.atomic
def publish(topic_id, expected, *, actor):
    """Publish the exact reviewed set for one topic. Never accept a selected subset."""
    from .corrections import apply_key
    from .ingest.pipeline import check_origins
    _check(actor)
    topic, program = _lock_topic(topic_id)
    drafts = list(topic.drafts.filter(status__in=PENDING).select_for_update().order_by("entity_type", "pk"))
    if not drafts:
        if all(topic.drafts.filter(pk=pk, status="published", draft_revision=rev).exists()
               for pk, rev in expected.items()):
            return None
        raise Conflict()
    if {d.pk: d.draft_revision for d in drafts} != expected:
        raise Conflict()
    # Check the lesson first. Lock existing questions in the same order as finalize().
    drafts.sort(key=lambda d: (d.entity_type != "topic", d.entity_type, d.live_id or 0, d.pk))
    prepared = []
    visible = topic.published
    for draft in drafts:
        if (draft.status != "approved" or not draft.approved_by_id or not draft.approved_at
                or draft.approved_hash != draft.payload_hash):
            raise ValidationError(f"Сначала проверьте материал «{draft}».")
        obj, archive = _prepare(topic, program, draft)
        if draft.entity_type == "topic":
            visible = obj.published
        elif obj.published and not visible:
            raise ValidationError("Включите публикацию конспекта темы в этот выпуск.")
        prepared.append((draft, obj, archive))
    with _publication_writes():
        release = Publication.objects.create(topic=topic, curriculum_id=program, subject_id=topic.subject_id,
                                             locale="ru", author=actor)
        for draft, obj, archive in prepared:
            retired = None
            if archive:
                archive.published = False
                retired = _write(archive)
            revision = _write(obj)
            if _digest({k: revision.data[k] for k in FIELDS[draft.entity_type]}) != _digest(draft.payload):
                raise Conflict()
            item = PublicationItem.objects.create(
                publication=release, draft=draft, draft_revision=draft.draft_revision,
                base_version=draft.base_version, revision=revision, archived_revision=retired,
                operation=draft.operation, reason=draft.reason, source_refs=draft.source_refs,
                approved_by=draft.approved_by, approved_at=draft.approved_at, approved_hash=draft.approved_hash,
            )
            check_origins(draft, item)
            if draft.operation == "key":
                apply_key(item)
            draft.live_id, draft.base_version = obj.pk, obj.version
            draft.status = "published"
            draft.draft_revision += 1
            draft.save()
    return release
