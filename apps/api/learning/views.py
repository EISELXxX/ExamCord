import json
from datetime import UTC, timedelta
from functools import wraps

from django.conf import settings
from django.contrib import auth
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, Prefetch, Q
from django.http import JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from fsrs import Card, Rating, Scheduler
from rest_framework import serializers

from . import assessment as exam
from .access import COURSE, CourseAccess
from .models import Attempt, BetaAccess, Flashcard, Review, Schedule, TopicState


class Problem(Exception):
    def __init__(self, code="invalid", status=400):
        self.code = code
        self.status = status


def post(func=None, *, anonymous=False, course=True):
    if func is None:
        return lambda fn: post(fn, anonymous=anonymous, course=course)

    @never_cache
    @require_POST
    @wraps(func)
    def view(request):
        try:
            if not anonymous and not request.user.is_authenticated:
                raise Problem("auth", 401)
            if request.content_type != "application/json":
                raise Problem()
            payload = json.loads(request.body)
            if not isinstance(payload, dict):
                raise Problem()
            with transaction.atomic():
                if request.user.is_authenticated:
                    request.user = User.objects.select_for_update().get(pk=request.user.pk)
                if not anonymous and course:
                    scope = request.course = CourseAccess.for_user(request.user)
                    if not scope.grant or payload.get("subject", scope.subject) != scope.subject:
                        raise Problem("forbidden", 403)
                return JsonResponse(func(request, payload))
        except Problem as e:
            return JsonResponse({"error": e.code}, status=e.status)
        except (json.JSONDecodeError, UnicodeDecodeError, serializers.ValidationError):
            return JsonResponse({"error": "invalid"}, status=400)
    return view


def identifier(data, field):
    value = data.get(field)
    if type(value) is not int or not 0 < value < 2**63:
        raise Problem()
    return value


def lookup(query, data, field):
    obj = query.filter(pk=identifier(data, field)).first()
    if obj is None:
        raise Problem("empty", 404)
    return obj


def active(scope):
    attempts = scope.attempts()
    attempt = attempts.filter(finished_at=None).first()
    if attempt and attempt.deadline and attempt.deadline <= timezone.now():
        attempts.filter(pk=attempt.pk, finished_at=None).update(finished_at=attempt.deadline)
        return None
    return attempt


def state_for(request):
    user = request.user if request.user.is_authenticated else None
    scope = CourseAccess.for_user(user)
    profile = {"id": user.pk, "email": user.email, "name": user.first_name, "staff": user.is_staff,
               "beta": hasattr(user, "beta_access"), "track": scope.track, "course": scope.public()} if user else None
    if scope.founder:
        profile["founderSubjects"] = [{"code": g.subject_id, "title": g.subject.title} for g in scope.choices]
    if not scope.grant:
        return {"user": profile, "topics": [], "history": [], "active": None, "level": None,
                "due": [], "reviewed": [], "read": [], "saved": [], "examReady": False}
    current = active(scope)
    history = list(scope.attempts().filter(finished_at__isnull=False))
    topics = scope.topics().annotate(
        quiz_count=Count("questions", filter=Q(questions__published=True, questions__mode="quiz")),
        test_count=Count("questions", filter=Q(questions__published=True, questions__mode="test")),
    ).prefetch_related(Prefetch("cards", queryset=Flashcard.objects.filter(published=True).order_by("pk")))
    topics = [{
        "id": t.pk, "code": t.code, "subject": t.subject_id, "section": t.section,
        "title": t.title, "description": t.description,
        "body": t.body, "quizCount": t.quiz_count, "testCount": t.test_count,
        "cards": [{"id": c.pk, "front": c.front, "back": c.back} for c in t.cards.all()],
    } for t in topics.order_by("position", "pk")]
    tracked = list(user.topicstate_set.filter(topic__in=scope.topics()))
    cards = [c["id"] for t in topics for c in t["cards"]]
    schedule = dict(user.schedule_set.filter(card__in=scope.cards()).values_list("card_id", "due"))
    now = timezone.now()
    full_exam = settings.FULL_EXAM_ENABLED and scope.subject == COURSE
    return {
        "user": profile,
        "topics": topics, "history": [exam.result(a) for a in history],
        "active": exam.play(current) if current else None,
        "level": exam.level(history) if full_exam else None,
        "due": sorted([c for c in cards if schedule.get(c, now) <= now], key=lambda c: schedule.get(c, now)),
        "reviewed": [c for c in cards if c in schedule],
        "read": [s.topic_id for s in tracked if s.read],
        "saved": [s.topic_id for s in tracked if s.saved],
        "examReady": full_exam and exam.ready(scope, exam.exam_pool(scope)),
    }


@never_cache
@ensure_csrf_cookie
@require_GET
def state(request):
    return JsonResponse(state_for(request))


class AccountInput(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    email = serializers.EmailField(max_length=150)


def account_input(payload):
    fields = AccountInput(data=payload)
    fields.is_valid(raise_exception=True)
    return fields.validated_data["name"], fields.validated_data["email"].casefold()


def limit_auth(request):
    key = "auth_" + request.META.get("REMOTE_ADDR", "") + request.path.replace("/", "-")
    count = cache.get(key, 0)
    if count >= 20:
        raise Problem("forbidden", 429)
    cache.set(key, count + 1, timeout=60)
    return key


def password(data):
    raw = data.get("password")
    if not isinstance(raw, str) or len(raw) > 256 or not raw:
        raise Problem()
    return raw


@post(anonymous=True)
def register(request, data):
    limit_auth(request)
    name, email = account_input(data)
    raw = password(data)
    try:
        validate_password(raw)
    except ValidationError:
        raise Problem("weak")
    try:
        user = User.objects.create_user(username=email, first_name=name, email=email, password=raw)
    except IntegrityError:
        raise Problem("exists", 409)
    auth.login(request, user)
    return state_for(request)


@post(anonymous=True)
def login(request, data):
    key = limit_auth(request)
    email = data.get("email")
    if not isinstance(email, str):
        raise Problem()
    user = auth.authenticate(request, username=email.strip().casefold(), password=password(data))
    if not user or hasattr(user, "beta_access"):
        raise Problem("auth", 401)
    cache.delete(key)
    auth.login(request, user)
    return state_for(request)


@post(anonymous=True)
def beta_login(request, data):
    key = limit_auth(request)
    digest = BetaAccess.fingerprint(data.get("code"))
    access = BetaAccess.objects.select_related("user").filter(
        digest=digest, user__is_active=True, user__is_staff=False, user__is_superuser=False,
    ).first()
    if not access or access.user.has_usable_password():
        raise Problem("auth", 401)
    auth.login(request, access.user)
    cache.delete(key)
    return state_for(request)


@post(anonymous=True)
def logout(request, data):
    auth.logout(request)
    return state_for(request)


@post(course=False)
def profile(request, data):
    user = request.user
    if hasattr(user, "beta_access"):
        user.first_name = serializers.CharField(max_length=60).run_validation(data.get("name"))
        user.save(update_fields=["first_name"])
        return state_for(request)
    name, email = account_input({"email": user.email, **data})
    user.first_name, user.username, user.email = name, email, email
    try:
        user.save(update_fields=["first_name", "username", "email"])
    except IntegrityError:
        raise Problem("exists", 409)
    return state_for(request)


@post(course=False)
def select_subject(request, data):
    scope = CourseAccess.for_user(request.user)
    if not scope.founder or data.get("ownerId", request.user.pk) != request.user.pk:
        raise Problem("forbidden", 403)
    subject = data.get("subject")
    if not isinstance(subject, str) or not any(g.subject_id == subject for g in scope.choices):
        raise Problem("empty", 404)
    scope.founder.selected_id = subject
    scope.founder.save(update_fields=["selected"])
    return state_for(request)


def topic_for(request, data):
    return lookup(request.course.topics(), data, "topicId")


@post
def read(request, data):
    TopicState.objects.update_or_create(user=request.user, topic=topic_for(request, data), defaults={"read": True})
    return state_for(request)


@post
def bookmark(request, data):
    row, _ = TopicState.objects.get_or_create(user=request.user, topic=topic_for(request, data))
    row.saved = not row.saved
    row.save(update_fields=["saved"])
    return state_for(request)


@post
def review(request, data):
    if data.get("ownerId", request.user.pk) != request.user.pk:
        raise Problem("auth", 403)
    card = lookup(request.course.cards(), data, "cardId")
    event, rating = data.get("eventId"), data.get("rating")
    if not isinstance(event, str) or not 1 <= len(event) <= 128 or type(rating) is not int or not 1 <= rating <= 4:
        raise Problem()
    now = timezone.now()
    try:
        at = parse_datetime(data["at"]) if "at" in data else now
        if not at or timezone.is_naive(at) or at > now + timedelta(minutes=5) or at < now - timedelta(days=365):
            raise Problem()
    except (ValueError, TypeError, OverflowError):
        raise Problem()
    row, created = Review.objects.get_or_create(
        user=request.user, event=event, defaults={"card": card, "rating": rating, "at": at},
    )
    if row.card_id != card.pk or row.rating != rating:
        raise Problem("conflict", 409)
    if created:
        # Replay in a deterministic order, including late-arriving offline events.
        scheduler = Scheduler(desired_retention=0.90, enable_fuzzing=False)
        events = Review.objects.filter(user=request.user, card=card).order_by("at", "event")
        fsrs_card = Card(card_id=card.pk)
        for entry in events:
            fsrs_card, _ = scheduler.review_card(fsrs_card, Rating(entry.rating), entry.at.astimezone(UTC))
        Schedule.objects.update_or_create(user=request.user, card=card,
                                          defaults={"state": fsrs_card.to_dict(), "due": fsrs_card.due})
    return state_for(request)


@post
def start(request, data):
    mode = data.get("mode")
    if mode not in ("quiz", "test", "exam"):
        raise Problem()
    user = request.user
    topic = None if mode == "exam" else topic_for(request, data)
    existing = active(request.course)
    if existing:
        if existing.mode == mode and existing.topic_id == (topic.pk if topic else None):
            return exam.play(existing)
        raise Problem("conflict", 409)
    # Preserve the legacy global one-active-attempt invariant without exposing its content.
    if user.attempt_set.filter(finished_at=None).exists():
        raise Problem("conflict", 409)
    deadline = None
    if mode == "exam":
        if not settings.FULL_EXAM_ENABLED or request.course.subject != COURSE:
            raise Problem("empty", 409)
        questions, error = exam.exam_questions(request.course, timezone.now())
        if error:
            raise Problem(error, 409)
        title = request.course.grant.subject.title
        deadline = timezone.now() + timedelta(minutes=exam.AssessmentBlueprint.minutes)
    else:
        questions = exam.practice_questions(topic, mode)
        if not questions:
            raise Problem("empty", 409)
        title = topic.title
    return exam.play(Attempt.objects.create(user=user, subject_id=request.course.subject,
                                            mode=mode, title=title, topic=topic,
                                            questions=questions, deadline=deadline))


def validate_answer(q, values, quiz):
    if not isinstance(values, list) or not all(isinstance(k, str) for k in values):
        raise Problem()
    ids = {o["id"] for o in q["options"]}
    if q["kind"] == "matching":
        if len(values) > 2 or not all(x in ids or x == "" for x in values):
            raise Problem()
        if quiz and (len(values) != 2 or not all(values)):
            raise Problem()
    elif (not set(values) <= ids or len(values) != len(set(values)) or (quiz and not values)
          or (q["kind"] != "multiple" and len(values) > 1)):
        raise Problem()


@post
def answer(request, data):
    a = lookup(request.course.attempts(), data, "attemptId")
    if a.finished_at or (a.deadline and a.deadline <= timezone.now()):
        raise Problem("expired", 409)
    qid = identifier(data, "questionId")
    q = next((q for q in a.questions if q["id"] == qid), None)
    if not q:
        raise Problem()
    values = data.get("answer")
    quiz = a.mode == "quiz"
    validate_answer(q, values, quiz)
    key = str(qid)
    if quiz and key in a.answers and a.answers[key] != values:
        raise Problem("conflict", 409)
    a.answers[key] = values
    a.save(update_fields=["answers"])
    response = {"saved": True}
    if quiz:
        response["feedback"] = exam.feedback(q)
    return response


@post
def finish(request, data):
    a = lookup(request.course.attempts(), data, "attemptId")
    if not a.finished_at:
        now = timezone.now()
        a.finished_at = min(now, a.deadline) if a.deadline else now
        a.save(update_fields=["finished_at"])
    return exam.result(a)
