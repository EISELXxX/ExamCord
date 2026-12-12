import hashlib
import secrets
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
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
            for key in Subject.objects.exclude(pk=owner.selected_id).values_list("pk", flat=True)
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


class ContentRevision(models.Model):
    model = models.CharField(max_length=40)
    object_id = models.PositiveBigIntegerField()
    version = models.PositiveIntegerField()
    data = models.JSONField()
    created_at = models.DateTimeField(default=timezone.now)
    # A pre-C1 snapshot has no attested program or locale.
    curriculum = models.ForeignKey(CurriculumVersion, on_delete=models.PROTECT, null=True)
    locale = models.CharField(max_length=10, null=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("model", "object_id", "version"), name="one_revision")]


class Content(models.Model):
    published = models.BooleanField("Опубликовано", default=False)
    version = models.PositiveIntegerField("Редакция", default=0, editable=False)

    class Meta:
        abstract = True

    @transaction.atomic
    def save(self, *args, **kwargs):
        self.full_clean()
        if self.pk:
            current = type(self).objects.select_for_update().get(pk=self.pk)
            if current.version != self.version:
                raise ValidationError("Изменения уже сохранены в другой сессии. Откройте свежую редакцию.")
        self.version += 1
        if kwargs.get("update_fields"):
            kwargs["update_fields"] = set(kwargs["update_fields"]) | {"version"}
        super().save(*args, **kwargs)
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


class Review(models.Model):
    user = models.ForeignKey(AUTH_USER, on_delete=models.CASCADE)
    card = models.ForeignKey(Flashcard, on_delete=models.PROTECT)
    event = models.CharField(max_length=128)
    rating = models.PositiveSmallIntegerField()
    at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=("user", "event"), name="unique_review_event")]


class Schedule(models.Model):
    user = models.ForeignKey(AUTH_USER, on_delete=models.CASCADE)
    card = models.ForeignKey(Flashcard, on_delete=models.PROTECT)
    due = models.DateTimeField()
    state = models.JSONField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=("user", "card"), name="one_schedule")]


class Attempt(models.Model):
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

    class Meta:
        ordering = ["-started_at", "-pk"]
        indexes = [models.Index(fields=["user", "subject", "-started_at", "-id"], name="attempt_subject_recent")]
        constraints = [models.UniqueConstraint(fields=("user",), condition=models.Q(finished_at=None),
                                                name="one_active_attempt")]
