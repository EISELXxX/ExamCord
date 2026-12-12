"""Student track assignment and live course access are independent."""
from dataclasses import dataclass

from django.db.models import F, Q
from django.utils import timezone

from .models import Attempt, Flashcard, Founder, SubjectAccess, Topic


TRACK_SUBJECTS = {
    "infomat": ("informatics", "mathematics"),
    "law_history": ("law", "world-history"),
    "chem_bio": ("chemistry", "biology"),
    "geo_bio": ("geography", "biology"),
}

# Public pilot and current exam blueprint.
COURSE = "informatics"


def grant_beta_course(beta):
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

    @classmethod
    def for_user(cls, user):
        track = track_for(user)
        if COURSE not in TRACK_SUBJECTS.get(track, ()):
            return cls(track)
        now = timezone.now()
        grants = user.subject_access.filter(
            Q(expires_at__isnull=True) | Q(expires_at__gt=now),
            status="active", starts_at__lte=now,
        )
        founder = getattr(getattr(user, "beta_access", None), "founder", None)
        if founder:
            # Unreleased courses may be inspected, but never drafts or another user's progress.
            choices = tuple(grants.select_related("subject").order_by("pk"))
            selected = next((g for g in choices if g.subject_id == founder.selected_id), None)
            return cls(track, selected or next(iter(choices), None), founder, choices)
        grant = grants.filter(subject_id=COURSE, subject__available=True, subject__curricula__status="active").first()
        return cls(track, grant)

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
            Q(topic__subject_id=F("subject_id")) | Q(mode="exam", topic__isnull=True),
            user_id=self.grant.user_id, subject_id=self.subject,
        )
