"""Django Admin pages for a signed, revision-specific review and publication flow."""
import json
import uuid
from functools import wraps

from django import forms
from django.conf import settings
from django.contrib import admin, messages
from django.core import signing
from django.core.exceptions import PermissionDenied, ValidationError
from django.forms.models import fields_for_model, model_to_dict
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from . import publication as pub
from .models import ContentDraft, Publication, PublicationItem, Topic, SourcePage
from .lesson import lesson_checklist


OWN = [{"rights": "own", "reference": "Авторский материал редактора"}]


def _page(request, template, title, *, status=200, **context):
    return render(request, "admin/orbit/" + template + ".html", {
        **admin.site.each_context(request), "title": title, **context,
    }, status=status)


def _editor(fn):
    @wraps(fn)
    def view(request, *args, **kwargs):
        if not pub.is_editor(request.user):
            raise PermissionDenied
        try:
            return fn(request, *args, **kwargs)
        except (pub.Conflict, signing.BadSignature):
            return _page(request, "error", "Материал уже изменился", status=409, errors=[pub.STALE])
        except ValidationError as error:
            return _page(request, "error", "Проверьте комплект", status=400, errors=error.messages)
    return view


def _ticket(request, action, data):
    if request.method == "GET":
        return signing.dumps(data, salt="orbit." + action)
    return signing.loads(request.POST.get("ticket", ""), salt="orbit." + action)


def _back(topic_id):
    return redirect(reverse("admin:learning_contentdraft_changelist") + f"?topic={topic_id}")


@_editor
@require_GET
def desk(request):
    topics = Topic.objects.filter(units__version__status="active", skills__isnull=False).distinct()
    key = request.GET.get("topic")
    topic = get_object_or_404(topics, pk=key) if key and key.isdecimal() else topics.first()
    drafts = list(topic.drafts.order_by("entity_type", "pk")) if topic else []
    for draft in drafts:
        draft.label = next((draft.payload.get(k) for k in ("title", "front", "text") if draft.payload.get(k)),
                           draft.external_id)
    pending = [d for d in drafts if d.status in pub.PENDING]
    ticket = _ticket(request, "release", [topic.pk, [[d.pk, d.draft_revision] for d in pending]]) if topic else ""
    return _page(request, "desk", "Черновики и публикация", topics=topics, topic=topic, drafts=drafts,
                 checklist=lesson_checklist(topic, pending) if topic else [],
                 pending=pending, ticket=ticket, ready=pending and all(d.status == "approved" for d in pending),
                 releases=Publication.objects.filter(topic=topic).order_by("-pk")[:10])


class MaterialForm(forms.Form):
    ticket = forms.CharField(widget=forms.HiddenInput)
    own = forms.BooleanField(label="Подтверждаю собственное авторство", required=False)
    source_refs = forms.JSONField(
        label="Другие источники", required=False, widget=forms.Textarea(attrs={"rows": 3}),
        help_text="Для сторонних материалов укажите источник и основание публикации в JSON.",
    )
    operation = forms.ChoiceField(label="Вид изменения", required=False)
    reason = forms.CharField(label="Причина замены или исправления ключа", required=False,
                             widget=forms.Textarea(attrs={"rows": 2}))

    def __init__(self, kind, topic, existing, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.kind = kind
        names = pub.FIELDS[kind]
        self.fields.update(fields_for_model(pub.MODELS[kind], fields=names))
        self.fields["published"].label = "Показывать ученику после выпуска"
        for name in names:
            field = self.fields[name]
            field.required = False
            if isinstance(field.widget, forms.Textarea):
                field.widget.attrs["rows"] = 14 if name == "body" else 3
        if "skill" in self.fields:
            self.fields["skill"].queryset = topic.skills.filter(subject=topic.subject)
        if existing and kind != "topic":
            self.fields["operation"].choices = [c for c in ContentDraft.OPERATIONS if c[0] in (
                "edit", "replace" if kind == "flashcard" else "key")]
            self.fields["operation"].help_text = (
                "Новое знание создаст другую карточку без прежнего расписания. Старую карточку сохраним в архиве."
                if kind == "flashcard" else
                "Исправление ключа обновит баллы отдельной записью и сохранит первоначальный результат."
            )
        else:
            del self.fields["operation"], self.fields["reason"]
        self.order_fields([*names, "operation", "reason", "own", "source_refs"])

    def clean(self):
        values = super().clean()
        if values.get("own") and values.get("source_refs"):
            raise ValidationError("Для внешних источников снимите отметку о собственном авторстве.")
        return values

    def payload(self):
        data = {k: self.cleaned_data[k] for k in pub.FIELDS[self.kind]}
        if data.get("skill"):
            data["skill"] = data["skill"].pk
        for key in ("options", "pairs", "correct"):
            if key in data and data[key] is None:
                data[key] = []
        if self.kind == "topic" and data["position"] is None:
            data["position"] = 0
        return data


@_editor
@require_http_methods(["GET", "POST"])
def write(request, topic_id, kind, live_id):
    if kind not in pub.MODELS or (kind == "topic" and live_id != topic_id):
        raise Http404
    topic = get_object_or_404(Topic, pk=topic_id)
    live = topic if kind == "topic" else None
    if live_id:
        if kind != "topic":
            live = get_object_or_404(pub.MODELS[kind], pk=live_id, topic=topic)
        if kind == "flashcard" and PublicationItem.objects.filter(archived_revision__object_id=live_id).exists():
            raise ValidationError("Эта карточка в архиве. Откройте актуальную редакцию в списке черновиков.")
        existing = ContentDraft.objects.filter(entity_type=kind, live_id=live_id).first()
        if existing and request.method == "GET":
            return redirect("admin:orbit_edit", pk=existing.pk)
    return _form(request, topic, kind, live, None)


@_editor
@require_http_methods(["GET", "POST"])
def edit(request, pk):
    draft = get_object_or_404(ContentDraft.objects.select_related("topic"), pk=pk)
    live = get_object_or_404(pub.MODELS[draft.entity_type], pk=draft.live_id) if draft.live_id else None
    return _form(request, draft.topic, draft.entity_type, live, draft)


def _form(request, topic, kind, live, draft):
    key = [topic.pk, kind, live.pk if live else None, draft.pk if draft else None]
    number = draft.draft_revision if draft else 0
    base = draft.base_version if draft else live.version if live else 0
    external = draft.external_id if draft else f"{kind}-{live.pk}" if live else uuid.uuid4().hex
    token = _ticket(request, "edit", [key, number, base, external])
    if request.method == "POST":
        identity, number, base, external = token
        if identity != key:
            raise pub.Conflict()
    initial = dict(draft.payload) if draft else model_to_dict(live, fields=pub.FIELDS[kind]) if live else {}
    if not draft and not base:
        initial["published"] = True
    if draft:
        initial["own"] = draft.source_refs == OWN
        initial["source_refs"] = None if initial["own"] else draft.source_refs
        if draft.status != "published":
            initial.update(operation=draft.operation, reason=draft.reason)
    initial["ticket"] = token
    form = MaterialForm(kind, topic, live is not None, request.POST if request.method == "POST" else None,
                        initial=initial)
    if form.is_valid():
        data = form.cleaned_data
        saved = pub.save_draft(
            actor=request.user, topic_id=topic.pk, entity_type=kind, live_id=key[2], external_id=external,
            namespace=draft.namespace if draft else "manual", expected=number, base_version=base,
            payload=form.payload(), source_refs=OWN if data["own"] else data["source_refs"] or [],
            operation=data.get("operation") or "edit", reason=data.get("reason", ""),
        )
        if saved.draft_revision == number:
            messages.info(request, "Изменений нет. Версия сохранена.")
        return redirect("admin:orbit_review", pk=saved.pk)
    return _page(request, "form", dict(ContentDraft.KINDS)[kind], form=form, topic=topic, kind=kind,
                 draft=draft, base=base)


def _show(value):
    if isinstance(value, bool):
        return "Да" if value else "Нет"
    if isinstance(value, (list, dict)):
        return json.dumps(value, ensure_ascii=False, indent=2)
    return value if value not in (None, "") else "—"


@_editor
@require_http_methods(["GET", "POST"])
def review(request, pk):
    draft = get_object_or_404(ContentDraft.objects.select_related("topic"), pk=pk)
    token = _ticket(request, "review", [pk, draft.draft_revision, draft.payload_hash])
    if request.method == "POST":
        target, expected, digest = token
        if target != pk:
            raise pub.Conflict()
        if request.POST.get("action") == "approve":
            pub.approve(pk, expected, digest, actor=request.user)
            messages.success(request, "Редакция проверена. Ученики увидят изменения после выпуска.")
        elif request.POST.get("action") == "withdraw":
            pub.withdraw(pk, expected, actor=request.user)
            messages.info(request, "Черновик отложен. Его можно вернуть в работу через редактор.")
        else:
            raise ValidationError("Выберите действие.")
        return _back(draft.topic_id)
    model = pub.MODELS[draft.entity_type]
    obj = model.objects.filter(pk=draft.live_id).first()
    old = model_to_dict(obj) if obj else {}
    rows = []
    for name in pub.FIELDS[draft.entity_type]:
        before, after = old.get(name), draft.payload[name]
        field = model._meta.get_field(name)
        choices = dict(field.choices or [])
        if name == "skill":
            choices = dict(draft.topic.skills.values_list("pk", "title"))
        if choices:
            before, after = choices.get(before, before), choices.get(after, after)
        rows.append((field.verbose_name, _show(before), _show(after), before != after))
    last = draft.publicationitem_set.order_by("-pk").first()
    rows.append(("Источники", _show(last.source_refs if last else []), _show(draft.source_refs),
                 not last or last.source_refs != draft.source_refs))
    from .ingest.pipeline import page_for
    pages = [(page_for(ref), ref["bbox"]) for ref in draft.source_refs if isinstance(ref, dict) and "version" in ref]
    return _page(request, "review", "Проверка материала", topic=draft.topic, draft=draft,
                 rows=rows, ticket=token, pages=pages)


@_editor
@require_GET
def source(request, pk):
    from .ingest.archive import digest
    page = get_object_or_404(SourcePage, pk=pk)
    path = settings.INGEST_ROOT / "previews" / page.preview_sha256
    if not path.is_file() or digest(path) != page.preview_sha256:
        raise Http404
    response = FileResponse(path.open("rb"), content_type="image/png")
    response["Cache-Control"] = "private, no-store"
    return response


@_editor
@require_POST
def publish(request, topic_id):
    target, expected = _ticket(request, "release", None)
    if target != topic_id:
        raise pub.Conflict()
    release = pub.publish(topic_id, dict(expected), actor=request.user)
    if release:
        messages.success(request, f"Выпуск № {release.pk} опубликован. Материалов в выпуске — {len(expected)}.")
    return _back(topic_id)
