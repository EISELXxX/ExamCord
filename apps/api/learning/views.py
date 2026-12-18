import hashlib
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
from django.db.models import Prefetch, Q
from django.http import JsonResponse
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac
from django.utils.dateparse import parse_datetime
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST
from fsrs import Card, Rating
from . import daily, growth, history as thematic
from .forms import definitions, proficiency
from .models import StudySettings, StudyImage
from rest_framework import serializers

from . import assessment as exam
from .access import COURSE, HISTORY, CourseAccess, subjects_for
from .corrections import finalize
from .lesson import student_lesson
from .models import Attempt, BetaAccess, Flashcard, Review, Schedule, TopicState


class Problem(Exception):
    def __init__(self, code="invalid", status=400):
        self.code = code
        self.status = status


def session_tag(key):
    # Public binding, never a bearer credential or the Django cookie itself.
    return salted_hmac("orbit.principal.v1", key, algorithm="sha256").hexdigest()


def post(func=None, *, anonymous=False, course=True, bind_session=True):
    if func is None:
        return lambda fn: post(fn, anonymous=anonymous, course=course, bind_session=bind_session)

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
                    current = User.objects.select_for_update().get(pk=request.user.pk)
                    if not current.is_active or current.password != request.user.password:
                        raise Problem("auth", 401)
                    request.user = current
                    if bind_session:
                        tag = request.headers.get("X-Orbit-Session", "")
                        if not constant_time_compare(tag, session_tag(request.session.session_key)):
                            raise Problem("session_changed", 409)
                        if payload.get("ownerId", current.pk) != current.pk:
                            raise Problem("auth", 403)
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
        finalize(attempt, attempt.deadline)
        return None
    return attempt


def state_for(request):
    user = request.user if request.user.is_authenticated else None
    scope = CourseAccess.for_user(user)
    profile = {"session": session_tag(request.session.session_key), "id": user.pk, "email": user.email, "name": user.first_name, "staff": user.is_staff,
               "beta": hasattr(user, "beta_access"), "track": scope.track, "course": scope.public()} if user else None
    if user:
        prefs = getattr(user, 'studysettings', None)
        intake = prefs.intake if prefs else {}
        intake = {k: v for k, v in intake.items() if k not in ('ratings','challenges','minutes','days','time','formats')}
        profile['intake'] = intake if not scope.track or intake.get('track') == scope.track else {}
        if scope.grant:
            entry = prefs.placements.get(scope.subject, {}) if prefs else {}
            ids = set(scope.topics().values_list('pk', flat=True))
            result = entry.get('result')
            if result and any(r['topic'] not in ids for r in result['rows']):
                result = None
            profile['placement'] = dict(pending=bool(entry.get('run')), token=entry.get('run', {}).get('token'), result=result)
        profile["growth"] = growth.rewards(user)
    if scope.track:
        from .planner import planner
        profile.update(subjects=scope.catalog(), selectedSubject=scope.selected, planner=planner(user, scope))
    if scope.founder:
        profile["founderSubjects"] = [{"code": g.subject_id, "title": g.subject.title} for g in scope.choices]
    if not scope.grant:
        return {"user": profile, "topics": [], "history": [], "active": None, "level": None,
                "due": [], "reviewed": [], "read": [], "saved": [], "examReady": False}
    current = active(scope)
    history = list(scope.attempts().filter(finished_at__isnull=False).prefetch_related("corrections__item__revision"))
    topics = list(scope.topics().order_by("position", "pk").prefetch_related(
        Prefetch("cards", queryset=Flashcard.objects.filter(published=True).order_by("pk"))))
    credits = {}
    if scope.subject == HISTORY:
        for pk, digest, data in StudyImage.objects.filter(topic__in=topics).values_list(
                'topic_id', 'digest', 'attribution').order_by('pk'):
            credits.setdefault(pk, []).append(dict(data, image=f'/api/v1/media/{pk}/{digest}/'))
    forms = definitions(topics, summary=True)
    results = [exam.result(a) for a in history]
    sizes = {t.pk: {"quiz": [], "test": []} for t in topics}
    for (pk, mode, _), definition in forms.items():
        if pk is not None:
            sizes[pk][mode].append(len(definition.questions))
    for attempt, report in zip(history, results):
        if attempt.purpose == "practice":
            current_form = forms.get((attempt.topic_id, attempt.mode, attempt.form))
            if not current_form or {q.pk for q in current_form.questions} != {q["id"] for q in attempt.questions}:
                report["sameForm"] = False
    topics = [{
        "id": t.pk, "code": t.code, "subject": t.subject_id, "section": t.section,
        "title": t.title, "description": t.description,
        **({"imageCredits": credits[t.pk]} if t.pk in credits else {}),
        **student_lesson(t.body), "quizCount": sum(sizes[t.pk]["quiz"]),
        "testCount": sum(sizes[t.pk]["test"]), "forms": sizes[t.pk],
        "cards": [{"id": c.pk, "revision": c.version, "front": c.front, "back": c.back} for c in t.cards.all()],
    } for t in topics]
    tracked = list(user.topicstate_set.filter(topic__in=scope.topics()))
    full_exam = settings.FULL_EXAM_ENABLED and scope.subject == COURSE
    return {
        "user": profile,
        "topics": topics, "history": results, "evidence": growth.evidence(history, results, topics), "skills": proficiency(history, results),
        "miniReady": (None, "test", 1) in forms,
        "active": exam.play(current) if current else None,
        "level": exam.level(history) if full_exam else None,
        **daily.daily(user, scope, topics, timezone.now()),
        "read": [s.topic_id for s in tracked if s.read],
        "saved": [s.topic_id for s in tracked if s.saved],
        "historyDateForms": list(thematic.date_forms(scope, summary=True)),
        "examReady": (thematic.ready(scope) if scope.subject == HISTORY
                      else full_exam and exam.ready(scope, exam.exam_pool(scope))),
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


def open_session(request, user):
    # Even a second login as the same user must fence off an old queued logout.
    if request.user.is_authenticated and request.user.pk == user.pk:
        request.session.cycle_key()
    auth.login(request, user)
    return state_for(request)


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


@post(anonymous=True, bind_session=False)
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
    return open_session(request, user)


@post(anonymous=True, bind_session=False)
def login(request, data):
    key = limit_auth(request)
    email = data.get("email")
    if not isinstance(email, str):
        raise Problem()
    user = auth.authenticate(request, username=email.strip().casefold(), password=password(data))
    if not user or hasattr(user, "beta_access"):
        raise Problem("auth", 401)
    cache.delete(key)
    return open_session(request, user)


@post(anonymous=True, bind_session=False)
def beta_login(request, data):
    key = limit_auth(request)
    digest = BetaAccess.fingerprint(data.get("code"))
    access = BetaAccess.objects.select_related("user").filter(
        digest=digest, user__is_active=True, user__is_staff=False, user__is_superuser=False,
    ).first()
    if not access or access.user.has_usable_password():
        raise Problem("auth", 401)
    cache.delete(key)
    return open_session(request, access.user)


@post(anonymous=True)
def logout(request, data):
    from .models import SocialProfile
    if request.user.is_authenticated:
        SocialProfile.objects.filter(user=request.user).update(seen=None, activity="")
    auth.logout(request)
    # flush() has revoked the server session. A late Set-Cookie deletion would
    # otherwise clear a newer login in another tab, even for the same student.
    request.COOKIES.pop(settings.SESSION_COOKIE_NAME, None)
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
    if not scope.track or data.get("ownerId", request.user.pk) != request.user.pk:
        raise Problem("forbidden", 403)
    subject = data.get("subject")
    if not isinstance(subject, str):
        raise Problem()
    if scope.founder:
        if not any(g.subject_id == subject for g in scope.choices):
            raise Problem("empty", 404)
        scope.founder.selected_id = subject
        scope.founder.save(update_fields=["selected"])
    else:
        # Selecting a coming-soon page never grants a course.
        if subject not in subjects_for(scope.track):
            raise Problem("forbidden", 403)
        StudySettings.objects.update_or_create(user=request.user, defaults={"selected_id": subject})
        # The reverse relation may already be cached on this request's User.
        request.user.refresh_from_db()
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
    row.saved = data.get("saved")
    if type(row.saved) is not bool:
        raise Problem()
    row.save(update_fields=["saved"])
    return state_for(request)


@post
def daily_limit(request, data):
    limit = data.get("limit")
    if type(limit) is not int or not 0 <= limit <= 20:
        raise Problem()
    StudySettings.objects.update_or_create(user=request.user, defaults={"daily_limit": limit})
    return state_for(request)


@post
def review(request, data):
    card_id = identifier(data, "cardId")
    event, rating = data.get("eventId"), data.get("rating")
    if not isinstance(event, str) or not 1 <= len(event) <= 128 or type(rating) is not int or not 1 <= rating <= 4:
        raise Problem()
    now = timezone.now()
    previous = Review.objects.filter(user=request.user, event=event).first()
    try:
        at = parse_datetime(data["at"]) if "at" in data else now
        if not at or timezone.is_naive(at):
            raise Problem("invalid_at")
    except (ValueError, TypeError, OverflowError):
        raise Problem("invalid_at")
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    if previous:
        if previous.fingerprint and fingerprint != previous.fingerprint:
            raise Problem("conflict", 409)
        if (previous.card_id != card_id or previous.rating != rating
                or ("at" in data and previous.at != at)):
            raise Problem("conflict", 409)
    else:
        if at > now + timedelta(minutes=5) or at < now - timedelta(days=365):
            raise Problem("invalid_at")
        card = request.course.cards().filter(pk=card_id).first()
        if not card:
            if Flashcard.objects.filter(pk=card_id, topic__subject_id=request.course.subject).filter(
                    Q(published=False) | Q(topic__published=False)).exists():
                raise Problem("archived", 410)
            raise Problem("empty", 404)
        if data.get("revision", card.version) != card.version:
            raise Problem("archived", 410)
        schedule = Schedule.objects.filter(user=request.user, card=card).first()
        if not schedule:
            if card.topic_id not in daily.unlocked(request.user, request.course):
                raise Problem("locked", 409)
            limit, used = daily.budget(request.user, now)
            if used >= limit:
                raise Problem("daily_limit", 409)
        Review.objects.create(user=request.user, event=event, card=card, rating=rating, at=at,
                              card_revision=card.version, received_at=now, fingerprint=fingerprint,
                              scheduler=daily.VERSION)
        # Replay in a deterministic order, including late-arriving offline events.
        scheduler = daily.scheduler()
        events = Review.objects.filter(user=request.user, card=card).order_by("at", "event")
        fsrs_card = Card(card_id=card.pk)
        for entry in events:
            fsrs_card, _ = scheduler.review_card(fsrs_card, Rating(entry.rating), entry.at.astimezone(UTC))
        Schedule.objects.update_or_create(user=request.user, card=card,
                                          defaults={"introduced": schedule.introduced if schedule else timezone.localdate(now),
                                                    "state": fsrs_card.to_dict(), "due": fsrs_card.due})
    if data.get("ackOnly") is True:
        return {"ack": event, "ownerId": request.user.pk, "subject": request.course.subject}
    return state_for(request)


@post
def start(request, data):
    mode = data.get("mode")
    if mode not in ("quiz", "test", "exam"):
        raise Problem()
    user = request.user
    mini = data.get("purpose") == "mini"
    dates = data.get("purpose") == "dates"
    number = data.get("form", 1)
    if type(number) is not int or not 1 <= number <= 32767 or ((mini or mode == "exam") and number != 1):
        raise Problem()
    if mini and (mode != "test" or data.get("topicId") is not None):
        raise Problem()
    if dates and (mode != "quiz" or data.get("topicId") is not None or
                  request.course.subject != HISTORY or number > 10):
        raise Problem()
    purpose = "dates" if dates else "mini" if mini else "exam" if mode == "exam" else "practice"
    topic = None if dates or mini or mode == "exam" else topic_for(request, data)
    existing = active(request.course)
    if existing:
        if existing.mode == mode and existing.form == number and existing.topic_id == (topic.pk if topic else None):
            return exam.play(existing)
        raise Problem("conflict", 409)
    if user.attempt_set.filter(subject_id=request.course.subject, finished_at=None).exists():
        raise Problem("conflict", 409)
    deadline = None
    if mode == "exam" and request.course.subject == HISTORY:
        questions = thematic.questions(request.course)
        if not questions:
            raise Problem("empty", 409)
        title = "История Казахстана · Смешанный пробник"
        deadline = timezone.now() + timedelta(minutes=40)
    elif mode == "exam":
        if not settings.FULL_EXAM_ENABLED or request.course.subject != COURSE:
            raise Problem("empty", 409)
        questions, error = exam.exam_questions(request.course, timezone.now())
        if error:
            raise Problem(error, 409)
        title = request.course.grant.subject.title
        deadline = timezone.now() + timedelta(minutes=exam.AssessmentBlueprint.minutes)
    else:
        if dates:
            form = thematic.date_forms(request.course).get(number)
        else:
            subset = [topic] if topic and request.course.subject == HISTORY else request.course.topics()
            form = definitions(subset).get((topic.pk if topic else None, mode, number))
        if not form:
            raise Problem("empty", 409)
        seen = {q["family"] for items in request.course.attempts().values_list("questions", flat=True)
                for q in items if "family" in q}
        questions = [exam.snapshot(q, q.family not in seen, mode == "quiz") for q in form.questions]
        if dates:
            title = f"100 дат · {number * 10 - 9}–{number * 10}"
        elif mini:
            title = "Мини-проверка · Системы счисления и логика"
        elif mode == "quiz":
            title = f"{topic.title} · Квиз {number}"
        else:
            title = f"{topic.title} · Тест {number}"
    return exam.play(Attempt.objects.create(user=user, subject_id=request.course.subject,
                                            mode=mode, title=title, topic=topic, form=number, purpose=purpose,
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
    a = lookup(request.course.attempts().select_for_update(of=("self",)), data, "attemptId")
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
        response["feedback"] = exam.feedback(exam.display_questions([q])[0])
    return response


@post
def finish(request, data):
    a = lookup(request.course.attempts(), data, "attemptId")
    return exam.result(finalize(a))


@post(course=False)
def save_plan(request, data):
    from .planner import planner, valid
    scope = CourseAccess.for_user(request.user)
    current = planner(request.user, scope) if scope.track else None
    if not current or data.get("track") != scope.track:
        raise Problem("forbidden", 403)
    if type(data.get("version")) is not int or data["version"] != current["version"]:
        raise Problem("conflict", 409)
    saved = {"version": current["version"] + 1}
    if data.get("reset") is not True:
        if not valid(data, current["rows"]):
            raise Problem()
        saved.update({key: data[key] for key in ("track", "target", "manual", "locked", "scores", "date")})
    StudySettings.objects.update_or_create(user=request.user, defaults={"plan": saved})
    request.user.refresh_from_db()
    return state_for(request)



@never_cache
@require_GET
def study_image(request, topic, digest):
    from django.http import Http404, HttpResponse
    scope = CourseAccess.for_user(request.user)
    if not scope.grant or topic >= 2**63:
        raise Http404
    image = StudyImage.objects.filter(topic_id=topic, digest=digest, topic__in=scope.topics()).first()
    if not image or image.mime not in ("image/webp", "image/svg+xml"):
        raise Http404
    return HttpResponse(bytes(image.content), content_type=image.mime, headers={
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
    })
