from django.contrib import admin
from django.urls import path, reverse
from django.utils.html import format_html

from . import editor
from .models import (ContentDraft, ContentRevision, Flashcard, Publication, PublicationItem,
                     Question, ResultCorrection, Topic)
from .publication import is_editor


admin.site.site_header = "Orbit · Редактор"
admin.site.site_title = "Редактор Orbit"
admin.site.index_title = "Материалы"


class ReadOnly(admin.ModelAdmin):
    actions = None
    list_per_page = 50
    list_select_related = True

    def has_module_permission(self, request):
        return is_editor(request.user)

    def has_view_permission(self, request, obj=None):
        return is_editor(request.user)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(ContentDraft)
class DraftAdmin(ReadOnly):
    def get_urls(self):
        view = self.admin_site.admin_view
        return [
            path("", view(editor.desk), name="learning_contentdraft_changelist"),
            path("write/<int:topic_id>/<str:kind>/<int:live_id>/", view(editor.write), name="orbit_write"),
            path("edit/<int:pk>/", view(editor.edit), name="orbit_edit"),
            path("review/<int:pk>/", view(editor.review), name="orbit_review"),
            path("publish/<int:topic_id>/", view(editor.publish), name="orbit_publish"),
        ]


class LiveAdmin(ReadOnly):
    @admin.display(description="Редактор")
    def draft_link(self, obj):
        key = obj.pk if isinstance(obj, Topic) else obj.topic_id
        url = reverse("admin:orbit_write", args=[key, obj._meta.model_name, obj.pk])
        return format_html('<a href="{}">Черновик</a>', url)


@admin.register(Topic)
class TopicAdmin(LiveAdmin):
    list_display = ("title", "subject", "code", "section", "published", "version", "draft_link")
    list_filter = ("subject", "published", "section")
    search_fields = ("code", "title", "body")


@admin.register(Flashcard)
class CardAdmin(LiveAdmin):
    list_display = ("__str__", "topic", "published", "version", "draft_link")
    list_filter = ("published", "topic")
    search_fields = ("front", "back")


@admin.register(Question)
class QuestionAdmin(LiveAdmin):
    list_display = ("__str__", "topic", "mode", "kind", "difficulty", "published", "version", "draft_link")
    list_filter = ("published", "mode", "kind", "difficulty", "topic")
    search_fields = ("text", "family")


@admin.register(ContentRevision)
class RevisionAdmin(ReadOnly):
    list_display = ("__str__", "model", "object_id", "version", "curriculum", "locale", "created_at")
    list_filter = ("model", "curriculum")
    ordering = ("-pk",)


class ItemInline(admin.StackedInline):
    model = PublicationItem
    extra = 0
    fields = ("snapshot", "archived_revision", "base_version", "operation", "reason",
              "source_refs", "approved_by", "approved_at", "approved_hash", "draft_revision")
    readonly_fields = fields

    @admin.display(description="Опубликованная редакция")
    def snapshot(self, item):
        return format_html('<a href="{}">{}</a>', reverse(
            "admin:learning_contentrevision_change", args=[item.revision_id]), item.revision)

    def has_view_permission(self, request, obj=None):
        return is_editor(request.user)

    def has_add_permission(self, request, obj=None):
        return False

    has_change_permission = has_delete_permission = has_add_permission


@admin.register(Publication)
class PublicationAdmin(ReadOnly):
    list_display = ("__str__", "subject", "curriculum", "locale", "author", "created_at")
    ordering = ("-pk",)
    inlines = (ItemInline,)


@admin.register(ResultCorrection)
class CorrectionAdmin(ReadOnly):
    list_display = ("id", "attempt_id", "release", "original_score", "previous_score", "adjusted_score", "created_at")
    readonly_fields = ("release",)
    ordering = ("-pk",)

    @admin.display(description="Выпуск")
    def release(self, obj):
        pk = obj.item.publication_id
        return format_html('<a href="{}">#{}</a>', reverse("admin:learning_publication_change", args=[pk]), pk)
