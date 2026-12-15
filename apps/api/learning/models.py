import hashlib
import secrets
import uuid
from contextlib import contextmanager
from contextvars import ContextVar

from django.conf import settings
from django.core.exceptions import PermissionDenied, ValidationError
from django.core.validators import RegexValidator
from django.db import models, transaction
from django.forms.models import model_to_dict
from django.utils import timezone


AUTH_USER = settings.AUTH_USER_MODEL


class Subject(models.Model):
    code = models.SlugField("Код", primary_key=True)
    title = models.CharField("Название", max_length=100)
    available = models.BooleanField("Курс открыт", default=False)

    @transaction.atomic
    def save(self, *args, **kwargs):
        adding = self._state.adding
        super().save(*args, **kwargs)
        if adding:
            founder = Founder.objects.select_related("beta").first()
            if founder:
                SubjectAccess.objects.get_or_create(user_id=founder.beta.user_id, subject=self,
                                                    defaults={"source": "beta"})

    def __str__(self):
        return self.title


class CurriculumVersion(models.Model):
    subject = models.ForeignKey(Subject, on_delete=models.PROTECT, related_name="curricula")
    code = models.SlugField()
    source_url = models.URLField(max_length=500)
    source_hash = models.CharField(max_length=64, validators=[RegexValidator(r"^[0-9a-f]{64}$")])
    status = models.CharField(max_length=12, default="draft",
                              choices=[("draft", "Черновик"), ("active", "Действует"), ("archived", "Архив")])

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("subject", "code"), name="unique_program_code"),
            models.UniqueConstraint(fields=("subject",), condition=models.Q(status="active"),
                                    name="one_active_program"),
        ]

    def __str__(self):
        return f"{self.subject} · {self.code}"


class BetaAccess(models.Model):
    TRACKS = (("infomat", "Инфомат"), ("law_history", "Основы права и всемирная история"),
              ("chem_bio", "Химия и биология"), ("geo_bio", "География и биология"))
    ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    user = models.OneToOneField(AUTH_USER, on_delete=models.CASCADE, related_name="beta_access")
    track = models.CharField(max_length=20, choices=TRACKS)
    digest = models.CharField(max_length=64, unique=True, editable=False)

    @classmethod
    def fingerprint(cls, code):
        if not isinstance(code, str) or len(code) > 96 or not code.isascii():
            return None
        compact = "".join(code.upper().replace("-", "").split())
        if len(compact) != 20 or any(char not in cls.ALPHABET for char in compact):
            return None
        return hashlib.sha256(compact.encode("ascii")).hexdigest()

    @classmethod
    @transaction.atomic
    def issue(cls, name, track):
        from django.contrib.auth.models import User
        if track not in dict(cls.TRACKS) or not name.strip() or len(name) > 60:
            raise ValueError("Invalid beta profile")
        user = User.objects.create_user(username="beta-" + uuid.uuid4().hex, first_name=name.strip())
        access = cls(user=user, track=track)
        code = access.rotate()
        from .access import grant_beta_course
        grant_beta_course(access)
        return access, code

    @transaction.atomic
    def rotate(self):
        # Invalidate any existing Django sessions when replacing a lost ID.
        self.user.set_unusable_password()
        self.user.save(update_fields=["password"])
        code = "-".join("".join(secrets.choice(self.ALPHABET) for _ in range(4)) for _ in range(5))
        self.digest = self.fingerprint(code)
        self.save()
        return code


class Founder(models.Model):
    """One locally provisioned learning account. No staff or auth administration rights."""
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    beta = models.OneToOneField(BetaAccess, on_delete=models.PROTECT)
    selected = models.ForeignKey(Subject, on_delete=models.PROTECT)

    class Meta:
        constraints = [models.CheckConstraint(condition=models.Q(id=1), name="one_founder")]

    @classmethod
    @transaction.atomic
    def issue(cls, name):
        beta, code = BetaAccess.issue(name, "infomat")
        owner = cls.objects.create(beta=beta, selected_id="informatics")
        SubjectAccess.objects.bulk_create([
            SubjectAccess(user=beta.user, subject_id=key, source="beta")
            for key in Subject.objects.exclude(pk__in=beta.user.subject_access.values("subject_id")).values_list("pk", flat=True)
        ])
        return owner, code


class StudentTrack(models.Model):
    """Email accounts only. BetaAccess remains authoritative for beta accounts."""
    user = models.OneToOneField(AUTH_USER, on_delete=models.CASCADE, related_name="student_track")
    track = models.CharField(max_length=20, choices=BetaAccess.TRACKS)


class SubjectAccess(models.Model):
    user = models.ForeignKey(AUTH_USER, on_delete=models.CASCADE, related_name="subject_access")
    subject = models.ForeignKey(Subject, on_delete=models.PROTECT)
    source = models.CharField(max_length=16, choices=[
        ("legacy", "До C1"), ("beta", "Бета-ID"), ("invite", "Приглашение"),
    ])
    status = models.CharField(max_length=12, default="active",
                              choices=[("active", "Действует"), ("revoked", "Отозвано")])
    starts_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("user", "subject"), name="one_subject_grant"),
            models.CheckConstraint(condition=models.Q(expires_at__isnull=True) |
                                   models.Q(expires_at__gt=models.F("starts_at")), name="valid_grant_interval"),
        ]


MODES = [("quiz", "Квиз"), ("test", "Тест"), ("exam", "Экзамен")]
KINDS = [
    ("single", "Один ответ"), ("multiple", "Несколько ответов"),
    ("matching", "Соответствие"), ("context", "С контекстом"),
]


class LocalSetup(models.Model):
    """Single explicit editor appointment. Deleting the owner does not reopen it."""
    owner = models.ForeignKey(AUTH_USER, null=True, on_delete=models.SET_NULL)


_writing = ContextVar("publication_write", default=False)


@contextmanager
def _publication_writes():
    """Narrow write capability for the transactional publisher."""
    token = _writing.set(True)
    try:
        yield
    finally:
        _writing.reset(token)


class ProtectedQuerySet(models.QuerySet):
    def update(self, *args, **kwargs):
        raise PermissionDenied("Материалы изменяются только через выпуск.")

    bulk_update = bulk_create = delete = update


class ProtectedRecord(models.Model):
    objects = ProtectedQuerySet.as_manager()

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        if not _writing.get():
            raise PermissionDenied("Изменения доступны только в редакторе черновиков.")
        return super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionDenied("Удаление истории запрещено.")


class ImmutableRecord(ProtectedRecord):
    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise PermissionDenied("История доступна только для чтения.")
        kwargs["force_insert"] = True
        return super().save(*args, **kwargs)


class ContentRevision(ImmutableRecord):
    model = models.CharField(max_length=40)
    object_id = models.PositiveBigIntegerField()
    version = models.PositiveIntegerField()
    data = models.JSONField()
    created_at = models.DateTimeField(default=timezone.now)
    # A pre-C1 snapshot has no attested program or locale.
    curriculum = models.ForeignKey(CurriculumVersion, on_delete=models.PROTECT, null=True)
    locale = models.CharField(max_length=10, null=True)

    class Meta:
        verbose_name = "редакция"
        verbose_name_plural = "История редакций"
        constraints = [models.UniqueConstraint(fields=("model", "object_id", "version"), name="one_revision")]

    def __str__(self):
        return f"{self.model} #{self.object_id} · v{self.version}"


class Content(ProtectedRecord):
    published = models.BooleanField("Опубликовано", default=False)
    version = models.PositiveIntegerField("Редакция", default=0, editable=False)

    class Meta:
        abstract = True

    @transaction.atomic
    def save(self, *args, **kwargs):
        if not _writing.get():
            raise PermissionDenied("Сначала подготовьте черновик.")
        if self.pk:
            current = type(self).objects.select_for_update().get(pk=self.pk)
            if current.version != self.version:
                raise ValidationError("Изменения уже сохранены в другой сессии. Откройте свежую редакцию.")
            fields = kwargs.get("update_fields")
            if fields is not None:
                if not fields:
                    return
                for field in self._meta.concrete_fields:
                    if field.name not in fields and field.attname not in fields:
                        setattr(self, field.attname, getattr(current, field.attname))
            if model_to_dict(current) == model_to_dict(self) and getattr(current, "legacy", None) == getattr(self, "legacy", None):
                return
        self.full_clean()
        self.version += 1
        if kwargs.get("update_fields"):
            kwargs["update_fields"] = set(kwargs["update_fields"]) | {"version"}
        super().save(*args, **kwargs)
        self.refresh_from_db()
        topic = self if isinstance(self, Topic) else self.topic
        ContentRevision.objects.create(model=self._meta.model_name, object_id=self.pk,
                                       version=self.version, data=model_to_dict(self),
                                       curriculum_id=topic.program_id(), locale="ru")


class Topic(Content):
    subject = models.ForeignKey(Subject, verbose_name="Предмет", on_delete=models.PROTECT)
    code = models.SlugField("Стабильный код", max_length=80)
    legacy = models.BooleanField(default=False, editable=False)
    title = models.CharField("Название", max_length=190)
    section = models.CharField("Раздел", max_length=160)
    position = models.PositiveIntegerField("Порядок", default=0)
    description = models.TextField("Краткое описание", blank=True)
    body = models.TextField("Конспект, Markdown", blank=True)

    def program_id(self):
        if not self.pk:
            return None
        return self.units.filter(version__subject_id=self.subject_id, version__status="active").values_list(
            "version_id", flat=True).first()

    def clean(self):
        if self.legacy and self._state.adding:
            raise ValidationError("Признак прежней темы устанавливает только миграция.")
        if self.pk and not Topic.objects.filter(pk=self.pk, code=self.code, subject_id=self.subject_id,
                                                legacy=self.legacy).exists():
            raise ValidationError("Нельзя менять предмет или стабильный код темы.")
        if self.published and not self.body.strip():
            raise ValidationError({"body": "Заполните конспект перед публикацией."})
        if self.published and not self.legacy:
            if not self.program_id() or not self.skills.filter(subject_id=self.subject_id).exists():
                raise ValidationError({"published": "Для публикации нужны действующая программа и навыки темы."})

    def __str__(self):
        return self.title

    class Meta:
        ordering = ["position", "pk"]
        constraints = [
            models.UniqueConstraint(fields=("subject", "code"), name="unique_topic_code"),
            models.CheckConstraint(condition=~models.Q(code=""), name="nonempty_topic_code"),
        ]
        verbose_name = "тема"
        verbose_name_plural = "Темы"


class CurriculumUnit(models.Model):
    version = models.ForeignKey(CurriculumVersion, on_delete=models.PROTECT, related_name="units")
    official_code = models.CharField(max_length=8)
    section_code = models.CharField(max_length=8)
    topic = models.ForeignKey(Topic, on_delete=models.PROTECT, related_name="units")
    required = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("version", "official_code"), name="one_official_code"),
            models.UniqueConstraint(fields=("version", "topic"), name="one_program_topic"),
        ]

    def clean(self):
        if self.topic_id and self.version_id and self.topic.subject_id != self.version.subject_id:
            raise ValidationError("Предмет темы отличается от предмета программы.")

    def save(self, *args, **kwargs):
        self.full_clean()
        return super().save(*args, **kwargs)


class Skill(models.Model):
    subject = models.ForeignKey(Subject, on_delete=models.PROTECT)
    code = models.SlugField(max_length=80)
    topic = models.ForeignKey(Topic, on_delete=models.PROTECT, related_name="skills")
    title = models.CharField(max_length=160)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("subject", "code"), name="unique_skill_code")]

    def clean(self):
        if self.topic_id and self.topic.subject_id != self.subject_id:
            raise ValidationError("Предмет навыка отличается от предмета темы.")
        if self.pk and not Skill.objects.filter(pk=self.pk, topic_id=self.topic_id, code=self.code,
                                                subject_id=self.subject_id).exists():
            raise ValidationError("Нельзя менять привязку существующего навыка.")

    def save(self, *args, **kwargs):
        self.full_clean()
        return super().save(*args, **kwargs)

    def __str__(self):
        return self.title


class LearningItem(Content):
    # Legacy rows and incomplete drafts may have no known skill.
    skill = models.ForeignKey(Skill, verbose_name="Навык", on_delete=models.PROTECT, null=True, blank=True)

    class Meta:
        abstract = True

    def clean(self):
        if not self.topic_id:
            return
        if self.skill_id:
            if not Skill.objects.filter(pk=self.skill_id, topic_id=self.topic_id,
                                        subject_id=models.F("topic__subject_id")).exists():
                raise ValidationError({"skill": "Выберите навык этой темы."})
        elif self.published and not Topic.objects.filter(pk=self.topic_id, legacy=True).exists():
            raise ValidationError({"skill": "Для публикации выберите навык темы."})


class Flashcard(LearningItem):
    topic = models.ForeignKey(Topic, verbose_name="Тема", related_name="cards", on_delete=models.PROTECT)
    front = models.TextField("Вопрос")
    back = models.TextField("Ответ")

    def __str__(self):
        return self.front[:80]

    class Meta:
        verbose_name = "карточка"
        verbose_name_plural = "Карточки"


def new_family():
    return uuid.uuid4().hex


class Question(LearningItem):
    topic = models.ForeignKey(Topic, verbose_name="Тема", related_name="questions", on_delete=models.PROTECT)
    mode = models.CharField("Назначение", max_length=12, choices=MODES, default="quiz")
    kind = models.CharField("Тип", max_length=12, choices=KINDS, default="single")
    family = models.CharField("Семейство", max_length=80, default=new_family,
                              help_text="У вариантов одной и той же задачи укажите одинаковый код.")
    difficulty = models.CharField("Сложность", max_length=1, default="A",
                                  choices=[("A", "A · Базовая"), ("B", "B · Средняя"), ("C", "C · Высокая")])
    text = models.TextField("Условие")
    context = models.TextField("Общий контекст", blank=True,
                               help_text="В экзамене ровно пять заданий должны ссылаться на одинаковый текст.")
    options = models.JSONField("Варианты", help_text='Например, [{"id":"A","text":"…"},{"id":"B","text":"…"}]')
    pairs = models.JSONField("Левая колонка", blank=True, default=list,
                             help_text='Для соответствия — два названия, например ["Первое","Второе"].')
    correct = models.JSONField("Ключ", help_text='Список ID, например ["A"]. Для соответствия — в порядке левой колонки.')
    explanation = models.TextField("Объяснение")

    def clean(self):
        super().clean()
        errors = {}
        options = self.options
        if not (isinstance(options, list) and 2 <= len(options) <= 12 and all(
                isinstance(o, dict) and set(o) == {"id", "text"} and
                all(isinstance(v, str) and v.strip() for v in o.values()) for o in options)):
            raise ValidationError({"options": "Укажите от 2 до 12 вариантов с полями id и text."})
        ids = {o["id"] for o in options}
        if len(ids) != len(options) or len({o["text"].strip().casefold() for o in options}) != len(options):
            errors["options"] = "Варианты и их идентификаторы должны быть уникальны."
        if not isinstance(self.correct, list) or not all(isinstance(k, str) and k in ids for k in self.correct):
            errors["correct"] = "Выберите ID из списка вариантов."
        elif self.kind == "matching":
            if len(self.correct) != 2:
                errors["correct"] = "Нужны два ответа."
        elif self.kind == "multiple":
            if not 1 <= len(self.correct) <= 3 or len(set(self.correct)) != len(self.correct):
                errors["correct"] = "Укажите от одного до трёх различных ответов."
        elif len(self.correct) != 1:
            errors["correct"] = "Нужен один ответ."
        if self.kind == "matching":
            if not (isinstance(self.pairs, list) and len(self.pairs) == 2 and all(
                    isinstance(v, str) and v.strip() for v in self.pairs)):
                errors["pairs"] = "Нужны две непустые строки."
        elif self.pairs:
            errors["pairs"] = "Левая колонка нужна только для соответствия."
        if self.kind == "context" and not self.context.strip():
            errors["context"] = "Заполните общий контекст."
        if self.mode == "exam" and self.kind in {"single", "context"} and len(options) != 4:
            errors["options"] = "Для задания ЕНТ с одним ответом нужны четыре варианта."
        if errors:
            raise ValidationError(errors)

    def __str__(self):
        return self.text[:80]

    class Meta:
        verbose_name = "задание"
        verbose_name_plural = "Задания"


class TopicState(models.Model):
    user = models.ForeignKey(AUTH_USER, on_delete=models.CASCADE)
    topic = models.ForeignKey(Topic, on_delete=models.CASCADE)
    read = models.BooleanField(default=False)
    saved = models.BooleanField(default=False)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("user", "topic"), name="one_topic_state")]


class StudySettings(models.Model):
    intake = models.JSONField(default=dict, blank=True)
    placements = models.JSONField(default=dict, blank=True)
    plan = models.JSONField(default=dict, blank=True)
    selected = models.ForeignKey(Subject, on_delete=models.SET_NULL, null=True, blank=True)
    user = models.OneToOneField(AUTH_USER, on_delete=models.CASCADE)
    daily_limit = models.PositiveSmallIntegerField(default=10)

    class Meta:
        constraints = [models.CheckConstraint(condition=models.Q(daily_limit__lte=20), name="max_new_cards")]


class Review(models.Model):
    card_revision = models.PositiveIntegerField(null=True)
    scheduler = models.CharField(max_length=32, default="legacy")
    received_at = models.DateTimeField(null=True)
    fingerprint = models.CharField(max_length=64, blank=True)
    user = models.ForeignKey(AUTH_USER, on_delete=models.CASCADE)
    card = models.ForeignKey(Flashcard, on_delete=models.PROTECT)
    event = models.CharField(max_length=128)
    rating = models.PositiveSmallIntegerField()
    at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=("user", "event"), name="unique_review_event")]


class Schedule(models.Model):
    introduced = models.DateField(null=True)
    user = models.ForeignKey(AUTH_USER, on_delete=models.CASCADE)
    card = models.ForeignKey(Flashcard, on_delete=models.PROTECT)
    due = models.DateTimeField()
    state = models.JSONField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=("user", "card"), name="one_schedule")]


class AttemptQuerySet(models.QuerySet):
    def update(self, *args, **kwargs):
        raise PermissionDenied("Изменение снимков попыток запрещено.")

    bulk_update = bulk_create = delete = update


class Attempt(models.Model):
    purpose = models.CharField(max_length=12, default="practice")
    form = models.PositiveSmallIntegerField(default=1)
    outcome = models.JSONField(null=True)
    objects = AttemptQuerySet.as_manager()
    user = models.ForeignKey(AUTH_USER, on_delete=models.CASCADE)
    subject = models.ForeignKey(Subject, on_delete=models.PROTECT)
    topic = models.ForeignKey(Topic, on_delete=models.PROTECT, null=True)
    mode = models.CharField(max_length=12, choices=MODES)
    title = models.CharField(max_length=220)
    blueprint = models.PositiveIntegerField(default=1)
    questions = models.JSONField()
    answers = models.JSONField(default=dict)
    started_at = models.DateTimeField(default=timezone.now)
    deadline = models.DateTimeField(null=True)
    finished_at = models.DateTimeField(null=True)

    def delete(self, *args, **kwargs):
        raise PermissionDenied("Удаление истории попыток запрещено.")

    @transaction.atomic
    def save(self, *args, **kwargs):
        if self.pk:
            current = Attempt.objects.select_for_update().get(pk=self.pk)
            if current.finished_at or any(getattr(current, k) != getattr(self, k) for k in (
                "questions", "user_id", "subject_id", "topic_id", "mode", "title", "blueprint", "purpose", "form", "started_at", "deadline",
            )):
                raise PermissionDenied("Снимок попытки доступен только для чтения.")
        return super().save(*args, **kwargs)

    class Meta:
        ordering = ["-started_at", "-pk"]
        indexes = [models.Index(fields=["user", "subject", "-started_at", "-id"], name="attempt_subject_recent")]
        constraints = [models.UniqueConstraint(fields=("user", "subject"), condition=models.Q(finished_at=None),
                                                name="one_active_subject_attempt")]


class ContentDraft(ProtectedRecord):
    KINDS = (("topic", "Конспект"), ("flashcard", "Карточка"), ("question", "Задание"))
    OPERATIONS = (("edit", "Редактура"), ("replace", "Новое знание"), ("key", "Исправление ключа"))
    STATES = (("draft", "Черновик"), ("approved", "Проверено"), ("published", "Опубликовано"),
              ("withdrawn", "Отложено"))
    namespace = models.SlugField(max_length=80)
    entity_type = models.CharField(max_length=16, choices=KINDS)
    external_id = models.CharField(max_length=160)
    locale = models.CharField(max_length=10, default="ru")
    topic = models.ForeignKey(Topic, on_delete=models.PROTECT, related_name="drafts")
    curriculum = models.ForeignKey(CurriculumVersion, on_delete=models.PROTECT)
    live_id = models.PositiveBigIntegerField(null=True)
    base_version = models.PositiveIntegerField()
    draft_revision = models.PositiveIntegerField(default=1)
    payload = models.JSONField()
    source_refs = models.JSONField(default=list)
    operation = models.CharField(max_length=12, choices=OPERATIONS, default="edit")
    reason = models.TextField(blank=True)
    payload_hash = models.CharField(max_length=64)
    status = models.CharField(max_length=12, choices=STATES, default="draft")
    approved_hash = models.CharField(max_length=64, blank=True)
    approved_by = models.ForeignKey(AUTH_USER, null=True, on_delete=models.PROTECT, related_name="+")
    approved_at = models.DateTimeField(null=True)
    edited_by = models.ForeignKey(AUTH_USER, on_delete=models.PROTECT, related_name="+")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "черновик"
        verbose_name_plural = "Черновики и публикация"
        constraints = [
            models.UniqueConstraint(fields=("namespace", "entity_type", "external_id", "locale"),
                                    name="one_import_identity"),
            models.UniqueConstraint(fields=("entity_type", "live_id"), name="one_live_identity"),
        ]

    def __str__(self):
        return f"{self.get_entity_type_display()} · {self.external_id}"


class Publication(ImmutableRecord):
    topic = models.ForeignKey(Topic, on_delete=models.PROTECT)
    subject = models.ForeignKey(Subject, on_delete=models.PROTECT)
    curriculum = models.ForeignKey(CurriculumVersion, on_delete=models.PROTECT)
    locale = models.CharField(max_length=10)
    author = models.ForeignKey(AUTH_USER, on_delete=models.PROTECT)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        verbose_name = "выпуск"
        verbose_name_plural = "Выпуски"

    def __str__(self):
        return f"Выпуск {self.pk} · {self.topic}"


class PublicationItem(ImmutableRecord):
    publication = models.ForeignKey(Publication, on_delete=models.PROTECT, related_name="items")
    draft = models.ForeignKey(ContentDraft, on_delete=models.PROTECT)
    draft_revision = models.PositiveIntegerField()
    base_version = models.PositiveIntegerField()
    revision = models.ForeignKey(ContentRevision, on_delete=models.PROTECT, related_name="+")
    archived_revision = models.ForeignKey(ContentRevision, null=True, on_delete=models.PROTECT, related_name="+")
    operation = models.CharField(max_length=12, choices=ContentDraft.OPERATIONS)
    reason = models.TextField(blank=True)
    source_refs = models.JSONField()
    approved_hash = models.CharField(max_length=64)
    approved_by = models.ForeignKey(AUTH_USER, on_delete=models.PROTECT)
    approved_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=("draft", "draft_revision"), name="one_draft_release")]


class ResultCorrection(ImmutableRecord):
    attempt = models.ForeignKey(Attempt, on_delete=models.PROTECT, related_name="corrections")
    item = models.ForeignKey(PublicationItem, on_delete=models.PROTECT)
    original_score = models.PositiveSmallIntegerField()
    previous_score = models.PositiveSmallIntegerField()
    adjusted_score = models.PositiveSmallIntegerField()
    item_score = models.PositiveSmallIntegerField()
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        verbose_name = "исправление результата"
        verbose_name_plural = "Исправления результатов"
        constraints = [models.UniqueConstraint(fields=("attempt", "item"), name="one_adjustment_per_key")]


class SourceDocument(ImmutableRecord):
    namespace = models.SlugField(max_length=80)
    external_id = models.CharField(max_length=160)

    class Meta:
        verbose_name_plural = "Документы"
        constraints = [models.UniqueConstraint(fields=("namespace", "external_id"), name="document_identity")]

    def __str__(self):
        return f"{self.namespace} / {self.external_id}"


class SourceVersion(ImmutableRecord):
    document = models.ForeignKey(SourceDocument, on_delete=models.PROTECT)
    sha256 = models.CharField(max_length=64, db_index=True)
    fingerprint = models.CharField(max_length=64, unique=True)
    title = models.CharField(max_length=240)
    edition = models.CharField(max_length=120)
    holder = models.CharField(max_length=240)
    rights = models.CharField(max_length=16)
    permission = models.TextField(blank=True)
    cloud_allowed = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Версии источников"

    def __str__(self):
        return f"{self.title} · {self.edition} · {self.sha256[:10]}"


class SourcePage(ImmutableRecord):
    version = models.ForeignKey(SourceVersion, on_delete=models.PROTECT)
    number = models.PositiveIntegerField()
    transform = models.JSONField()
    preview_sha256 = models.CharField(max_length=64)

    class Meta:
        verbose_name_plural = "Страницы"
        constraints = [models.UniqueConstraint(fields=("version", "number"), name="source_page_number")]

    def __str__(self):
        return f"{self.version} · стр. {self.number}"


class SourceLink(ImmutableRecord):
    item = models.ForeignKey(PublicationItem, on_delete=models.PROTECT, related_name="sources")
    page = models.ForeignKey(SourcePage, on_delete=models.PROTECT)
    bbox = models.JSONField()
    position = models.PositiveIntegerField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=("item", "position"), name="source_span")]


class ImportBatch(models.Model):
    input_sha256 = models.CharField(max_length=64, db_index=True)
    processor = models.CharField(max_length=80)
    actor = models.ForeignKey(AUTH_USER, on_delete=models.PROTECT)
    status = models.CharField(max_length=20)
    report = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "Загрузки ZIP"

    def __str__(self):
        return f"ZIP № {self.pk} · {self.status}"


class ImportTask(models.Model):
    batch = models.ForeignKey(ImportBatch, related_name="tasks", on_delete=models.PROTECT)
    filename = models.TextField()
    sha256 = models.CharField(max_length=64, blank=True)
    page = models.ForeignKey(SourcePage, null=True, on_delete=models.PROTECT)
    status = models.CharField(max_length=20)
    details = models.JSONField()
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "Задачи импорта"
        indexes = [models.Index(fields=["status", "updated_at"], name="import_status_time")]


class ProcessingCost(ImmutableRecord):
    task = models.OneToOneField(ImportTask, on_delete=models.PROTECT)
    engine = models.CharField(max_length=48)
    elapsed_ms = models.PositiveIntegerField()
    attempts = models.PositiveIntegerField()
    tokens = models.PositiveIntegerField(default=0)
    usd = models.DecimalField(max_digits=12, decimal_places=6, default=0)

    class Meta:
        verbose_name_plural = "Затраты на обработку"


class ImportRecord(ImmutableRecord):
    batch = models.ForeignKey(ImportBatch, on_delete=models.PROTECT)
    draft = models.ForeignKey(ContentDraft, related_name="imports", on_delete=models.PROTECT)
    draft_revision = models.PositiveIntegerField()
    payload_hash = models.CharField(max_length=64)
    input_sha256 = models.CharField(max_length=64)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("draft", "draft_revision"), name="one_import_per_revision")]


class SocialProfile(models.Model):
    user = models.OneToOneField(AUTH_USER, on_delete=models.CASCADE)
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    handle = models.CharField(max_length=24, unique=True)
    revision = models.PositiveIntegerField(default=0)
    preferences = models.JSONField(default=dict, blank=True)
    avatar = models.TextField(blank=True)
    banner = models.TextField(blank=True)
    seen = models.DateTimeField(null=True)
    activity = models.CharField(max_length=16, blank=True)


class Friendship(models.Model):
    sender = models.ForeignKey(SocialProfile, on_delete=models.CASCADE, related_name="sent")
    recipient = models.ForeignKey(SocialProfile, on_delete=models.CASCADE, related_name="received")
    accepted = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=~models.Q(sender=models.F("recipient")), name="different_people"),
            models.UniqueConstraint(models.functions.Least("sender", "recipient"),
                                    models.functions.Greatest("sender", "recipient"), name="one_friend_pair"),
        ]


class SocialBlock(models.Model):
    owner = models.ForeignKey(SocialProfile, on_delete=models.CASCADE, related_name="blocks")
    target = models.ForeignKey(SocialProfile, on_delete=models.CASCADE, related_name="blocked_by")

    class Meta:
        constraints = [models.UniqueConstraint(fields=("owner", "target"), name="one_block")]



class StudyImage(models.Model):
    """Immutable per-topic media stored with the database backup."""
    topic = models.ForeignKey(Topic, on_delete=models.PROTECT)
    digest = models.CharField(max_length=64)
    mime = models.CharField(max_length=32)
    content = models.BinaryField()
    attribution = models.JSONField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=("topic", "digest"), name="topic_image_hash")]


class ThematicBank(models.Model):
    curriculum = models.OneToOneField(CurriculumVersion, on_delete=models.PROTECT)
    variants = models.JSONField()
    archive_digest = models.CharField(max_length=64)
