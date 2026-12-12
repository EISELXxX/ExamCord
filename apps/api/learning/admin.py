from django.contrib import admin
from django import forms

from .models import Flashcard, Question, Topic

admin.site.site_header = "ЕНТ · Редактор"
admin.site.site_title = "Редактор ЕНТ"
admin.site.index_title = "Материалы"


class CheckedForm(forms.ModelForm):
    """Detect edits made after the admin page was opened."""
    original_version = forms.IntegerField(widget=forms.HiddenInput, required=False)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.initial["original_version"] = self.instance.version

    def clean(self):
        data = super().clean()
        if self.instance.pk and data.get("original_version") != self.instance.version:
            raise forms.ValidationError("Редакция изменилась. Обновите страницу и сверьте изменения.")
        return data


class ContentAdmin(admin.ModelAdmin):
    form = CheckedForm
    readonly_fields = ("version",)
    list_per_page = 50
    list_select_related = True

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Topic)
class TopicAdmin(ContentAdmin):
    list_display = ("title", "subject", "code", "section", "published", "version")
    list_filter = ("subject", "published", "section")
    search_fields = ("code", "title", "body")

    def get_readonly_fields(self, request, obj=None):
        return self.readonly_fields + (("code", "subject") if obj else ())


@admin.register(Flashcard)
class CardAdmin(ContentAdmin):
    list_display = ("__str__", "topic", "published", "version")
    list_filter = ("published", "topic")
    search_fields = ("front", "back")


@admin.register(Question)
class QuestionAdmin(ContentAdmin):
    class Media:
        css = {"all": ("learning/question.css",)}
        js = ("learning/question.js",)

    list_display = ("__str__", "topic", "mode", "kind", "difficulty", "published", "version")
    list_filter = ("published", "mode", "kind", "difficulty", "topic")
    search_fields = ("text", "family")
