"""Student track assignment and live course access are independent."""
from dataclasses import dataclass

from django.db.models import Count, F, Q
from django.utils import timezone

from .models import Attempt, Flashcard, Founder, Subject, SubjectAccess, Topic


TRACK_SUBJECTS = {
    "infomat": ("informatics", "mathematics"),
    "law_history": ("law", "world-history"),
    "chem_bio": ("chemistry", "biology"),
    "geo_bio": ("geography", "biology"),
}

COMMON = ("kazakhstan-history", "reading-literacy", "math-literacy")


def subjects_for(track):
    return TRACK_SUBJECTS[track] + COMMON if track in TRACK_SUBJECTS else ()


# Public pilot and current exam blueprint.
COURSE = "informatics"
HISTORY = "kazakhstan-history"


def grant_beta_course(beta):
    if Subject.objects.filter(pk=HISTORY, available=True, curricula__status="active").exists():
        SubjectAccess.objects.get_or_create(user=beta.user, subject_id=HISTORY, defaults={"source": "beta"})
    if COURSE in TRACK_SUBJECTS[beta.track]:
        SubjectAccess.objects.create(user=beta.user, subject_id=COURSE, source="beta")


def track_for(user):
    if not user or not user.is_authenticated or not user.is_active:
        return None
    beta = getattr(user, "beta_access", None)
    if beta:
        return beta.track if not (user.has_usable_password() or user.is_staff or user.is_superuser) else None
    if user.has_usable_password():
        return getattr(getattr(user, "student_track", None), "track", None)
    return None


@dataclass(frozen=True)
class CourseAccess:
    track: str | None
    grant: SubjectAccess | None = None
    founder: Founder | None = None
    choices: tuple[SubjectAccess, ...] = ()

    selected: str | None = None

    @classmethod
    def for_user(cls, user):
        track = track_for(user)
        if track not in TRACK_SUBJECTS:
            return cls(track)
        now = timezone.now()
        grants = user.subject_access.filter(
            Q(expires_at__isnull=True) | Q(expires_at__gt=now),
            status="active", starts_at__lte=now,
        ).select_related("subject").order_by("pk")
        founder = getattr(getattr(user, "beta_access", None), "founder", None)
        if founder:
            # Unreleased courses may be inspected, but never drafts or another user's progress.
            choices = tuple(grants)
            selected = next((g for g in choices if g.subject_id == founder.selected_id), next(iter(choices), None))
            return cls(track, selected, founder, choices, selected.subject_id if selected else None)
        allowed = subjects_for(track)
        choices = tuple(grants.filter(subject_id__in=allowed, subject__available=True,
                                      subject__curricula__status="active"))
        by_code = {g.subject_id: g for g in choices}
        code = getattr(getattr(user, "studysettings", None), "selected_id", None)
        if code not in allowed:
            code = next((s for s in allowed if s in by_code), allowed[0])
        return cls(track, by_code.get(code), None, choices, code)

    def catalog(self):
        codes = subjects_for(self.track)
        granted = {g.subject_id for g in self.choices}
        if self.founder:
            codes = tuple(dict.fromkeys((*codes, *sorted(granted))))
            codes = [code for code in codes if code in granted]
        subjects = Subject.objects.in_bulk(codes)
        totals = {}
        if self.choices:
            visible = Topic.objects.filter(subject_id__in=granted, published=True).filter(
                Q(legacy=True, units__isnull=True) |
                Q(units__version__subject_id=F("subject_id"), units__version__status="active"))
            for row in visible.values("subject_id").annotate(
                total=Count("pk", distinct=True),
                done=Count("pk", distinct=True, filter=Q(topicstate__user_id=self.choices[0].user_id,
                                                       topicstate__read=True)),
            ).order_by():
                totals[row["subject_id"]] = {"total": row["total"], "done": row["done"]}
        return [
            {**totals.get(code, {}), "code": code, "title": subjects[code].title,
             "group": "common" if code in COMMON else "profile" if code in TRACK_SUBJECTS[self.track] else "other",
             "status": "open" if code in granted else "closed" if subjects[code].available else "soon"}
            for code in codes if code in subjects
        ]

    @property
    def subject(self):
        return self.grant.subject_id if self.grant else None

    def public(self):
        if self.grant:
            return {"subject": self.subject, "expiresAt": self.grant.expires_at}
        return None

    def topics(self):
        # Preserve unmapped C0 lessons. New units must belong to the active program.
        return Topic.objects.filter(
            Q(legacy=True, units__isnull=True) |
            Q(units__version__subject_id=self.subject, units__version__status="active"),
            subject_id=self.subject, published=True,
        )

    def cards(self):
        return Flashcard.objects.filter(topic__in=self.topics(), published=True)

    def attempts(self):
        if not self.grant:
            return Attempt.objects.none()
        # Exam snapshots have no single topic. A practice snapshot must also match its topic.
        return Attempt.objects.filter(
            Q(topic__subject_id=F("subject_id")) | Q(mode="exam", topic__isnull=True) |
            Q(purpose="mini", topic__isnull=True) |
            Q(subject_id=HISTORY, purpose="dates", mode="quiz", topic__isnull=True),
            user_id=self.grant.user_id, subject_id=self.subject,
        )
