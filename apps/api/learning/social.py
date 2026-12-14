"""Session-bound contacts. Public handles are independent of sign-in credentials."""
import base64
import io
import re
import secrets
import uuid
from datetime import timedelta

from django.core.cache import cache
from django.db import IntegrityError
from django.db.models import Q
from django.db.models.functions import TruncDate
from django.utils import timezone
from PIL import Image

from .models import Attempt, BetaAccess, Friendship, SocialBlock, SocialProfile
from .views import Problem, post

DEFAULTS = dict(bio="", note="", color=0, theme=0, frame=0, badge=0, scene=0,
                mode="online", shareActivity=False, shareStats=False, allowRequests=True)
MODES = ("online", "away", "busy", "invisible")
ACTIVITIES = ("", "lesson", "cards", "test", "exam", "books")


def clean_image(value, size):
    if value == "":
        return ""
    if not isinstance(value, str) or len(value) > 1800000:
        raise Problem("picture")
    try:
        raw = base64.b64decode(value.split(",", 1)[-1], validate=True)
        with Image.open(io.BytesIO(raw), formats=["WEBP", "JPEG", "PNG"]) as image:
            if image.size != size or getattr(image, "is_animated", False):
                raise Problem("picture")
            result = io.BytesIO()
            image.convert("RGB").save(result, "WEBP", quality=85)
            return "data:image/webp;base64," + base64.b64encode(result.getvalue()).decode()
    except (OSError, ValueError, Image.DecompressionBombError, SyntaxError, EOFError):
        raise Problem("picture")


def handle(value):
    if not isinstance(value, str):
        raise Problem()
    value = value.strip().removeprefix("@").lower()
    if not re.fullmatch(r"[a-z][a-z0-9_]{2,23}", value) or BetaAccess.fingerprint(value):
        raise Problem("handle")
    return value


def edit(me, data):
    if data.get("revision") != me.revision:
        raise Problem("conflict", 409)
    me.handle = handle(data.get("handle"))
    prefs = {**DEFAULTS, **me.preferences}
    for key, maximum in (("bio", 240), ("note", 64)):
        value = data.get(key, "")
        if not isinstance(value, str) or len(value) > maximum or "\x00" in value:
            raise Problem()
        prefs[key] = value.strip()
    for key in ("shareActivity", "shareStats", "allowRequests"):
        if type(data.get(key)) is not bool:
            raise Problem()
        prefs[key] = data[key]
    for key, count in (("theme", 5), ("frame", 4), ("color", 5), ("badge", 5)):
        if type(data.get(key)) is not int or not 0 <= data[key] < count:
            raise Problem()
        prefs[key] = data[key]
    if "scene" in data:
        if type(data["scene"]) is not int or not 0 <= data["scene"] <= 10:
            raise Problem()
        prefs["scene"] = data["scene"]
    if "avatar" in data:
        me.avatar = clean_image(data["avatar"], (240, 240))
    if "banner" in data:
        me.banner = clean_image(data["banner"], (960, 320))
    me.preferences = prefs
    me.revision += 1
    try:
        me.save()
    except IntegrityError:
        raise Problem("taken", 409)


def contact(me, action, data):
    profiles = SocialProfile.objects.filter(user__is_active=True).exclude(pk=me.pk)
    if action == "invite":
        key = f"orbit:invite:{me.pk}"
        count = cache.get(key, 0)
        if count >= 15:
            raise Problem("rate_limit", 429)
        cache.set(key, count + 1, 60)
        other = profiles.filter(handle=handle(data.get("handle"))).first()
    else:
        try:
            uid = uuid.UUID(str(data.get("key")))
        except ValueError:
            raise Problem()
        other = profiles.filter(public_id=uid).first()
    if not other:
        raise Problem("unavailable", 404)
    # Serialize opposite invitations, acceptance, removal and blocking for this pair.
    pair = SocialProfile.objects.select_for_update().filter(pk__in=[me.pk, other.pk]).order_by("pk")
    other = next((p for p in list(pair) if p.pk != me.pk), None)
    if other is None:
        raise Problem("unavailable", 404)
    link = Friendship.objects.filter(Q(sender=me, recipient=other) | Q(sender=other, recipient=me)).first()
    if action == "unblock":
        SocialBlock.objects.filter(owner=me, target=other).delete()
        return
    if action == "block" and link:
        SocialBlock.objects.get_or_create(owner=me, target=other)
        link.delete()
        return
    if action == "invite" and not link:
        if (other.handle != handle(data["handle"]) or not other.preferences.get("allowRequests", True)
                or SocialBlock.objects.filter(Q(owner=me, target=other) | Q(owner=other, target=me)).exists()):
            raise Problem("unavailable", 404)
        Friendship.objects.create(sender=me, recipient=other)
    elif action == "accept" and link and link.recipient_id == me.pk and not link.accepted:
        link.accepted = True
        link.save(update_fields=["accepted"])
    elif action == "remove" and link and link.accepted:
        link.delete()
    elif action == "cancel" and link and not link.accepted:
        link.delete()
    else:
        raise Problem("relation", 409)


def stats(profile):
    dates = list(Attempt.objects.filter(user_id=profile.user_id, finished_at__isnull=False)
                 .annotate(day=TruncDate("finished_at")).values_list("day", flat=True))
    days = set(dates)
    day = timezone.localdate()
    if day not in days:
        day -= timedelta(days=1)
    streak = 0
    while day in days:
        streak += 1
        day -= timedelta(days=1)
    return dict(completed=len(dates), streak=streak)


def card(person, relation, known, now):
    key = str(person.public_id)
    info = dict(key=key, handle=person.handle, relation=relation)
    if relation not in ("self", "friend"):
        return info
    prefs = {**DEFAULTS, **person.preferences}
    mode = prefs["mode"]
    age = (now - person.seen).total_seconds() if person.seen else None
    online = mode != "invisible" and age is not None and age < 95
    info.update(name=person.user.first_name, revision=person.revision,
                status=mode if online else "offline",
                activity=person.activity if online and prefs["shareActivity"] else "",
                **{k: prefs[k] for k in ("note", "bio", "color", "theme", "frame", "badge", "scene")})
    info["pins"] = prefs.get("pins", [])
    if relation == "self":
        info.update(prefs)
    if not online and mode != "invisible" and age is not None:
        info["minutes"] = int(age // 60)
    if known.get(key) != person.revision:
        info.update(avatar=person.avatar, banner=person.banner)
    return info


@post(course=False)
def social(request, data):
    me, _ = SocialProfile.objects.defer("avatar", "banner").get_or_create(
        user=request.user, defaults={"handle": "entcord_" + secrets.token_hex(5)})
    action = data.get("action", "pulse")
    if action == "showcase":
        from .growth import rewards
        pins = data.get("pins")
        earned = rewards(request.user)["badges"]
        if (not isinstance(pins, list) or len(pins) > 3
                or any(not isinstance(k, str) or k not in earned or earned[k][0] < earned[k][1] for k in pins)
                or len(set(pins)) != len(pins)):
            raise Problem()
        me.preferences = {**me.preferences, "pins": pins}
        me.save(update_fields=["preferences"])
    elif action == "edit":
        edit(me, data)
    elif action == "mode":
        if data.get("mode") not in MODES:
            raise Problem()
        me.preferences = {**me.preferences, "mode": data["mode"]}
        me.save(update_fields=["preferences"])
    elif action in ("invite", "accept", "cancel", "remove", "block", "unblock"):
        contact(me, action, data)
    elif action != "pulse":
        raise Problem()
    now = timezone.now()
    activity = data.get("activity", "")
    if activity not in ACTIVITIES:
        raise Problem()
    me.seen = now if me.preferences.get("mode") != "invisible" else None
    me.activity = activity if me.seen and me.preferences.get("shareActivity") else ""
    me.save(update_fields=["seen", "activity"])
    known = data.get("known", {})
    if not isinstance(known, dict):
        raise Problem()
    mine = card(me, "self", known, now)
    people = []
    links = (Friendship.objects.filter(Q(sender=me) | Q(recipient=me))
             .select_related("sender__user", "recipient__user")
             .defer("sender__avatar", "sender__banner", "recipient__avatar", "recipient__banner"))
    for link in links:
        incoming = link.recipient_id == me.pk
        peer = link.sender if incoming else link.recipient
        if not peer.user.is_active:
            continue
        relation = "friend" if link.accepted else "incoming" if incoming else "outgoing"
        item = card(peer, relation, known, now)
        if link.accepted and data.get("view") == item["key"] and peer.preferences.get("shareStats"):
            item["stats"] = stats(peer)
        people.append(item)
    for block in me.blocks.select_related("target").only("target__public_id", "target__handle"):
        people.append(card(block.target, "blocked", known, now))
    if data.get("view") == "self":
        mine["stats"] = stats(me)
    return dict(me=mine, people=people)
