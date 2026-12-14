"""Daily introduction budget is charged on receipt, under the account row lock."""
from datetime import timedelta

from django.utils import timezone
from fsrs import Scheduler

from .models import StudySettings

VERSION = "fsrs-6.3.4-v1"


def scheduler():
    return Scheduler(
        parameters=(0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001,
                    1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014,
                    1.8729, 0.5425, 0.0912, 0.0658, 0.1542),
        learning_steps=(timedelta(minutes=1), timedelta(minutes=10)),
        relearning_steps=(timedelta(minutes=10),), desired_retention=0.90,
        maximum_interval=36500, enable_fuzzing=False,
    )


def budget(user, now):
    limit = StudySettings.objects.filter(user=user).values_list("daily_limit", flat=True).first()
    used = user.schedule_set.filter(introduced=timezone.localdate(now)).count()
    return (10 if limit is None else limit), used


def unlocked(user, scope):
    started = set(scope.attempts().exclude(topic=None).values_list("topic_id", flat=True))
    started.update(user.topicstate_set.filter(read=True).values_list("topic_id", flat=True))
    started.update(user.schedule_set.values_list("card__topic_id", flat=True))
    return started


def daily(user, scope, topics, now):
    schedule = dict(user.schedule_set.filter(card__in=scope.cards()).values_list("card_id", "due"))
    limit, used = budget(user, now)
    started = unlocked(user, scope)
    new = [card["id"] for t in topics if t["id"] in started for card in t["cards"] if card["id"] not in schedule]
    new = new[:max(0, limit-used)]
    due = sorted((k for k in schedule if schedule[k] <= now), key=lambda k: (schedule[k], k))
    return {"due": due + new, "reviewed": sorted(schedule), "dailyLimit": limit, "introduced": used,
            "newAvailable": len(new), "repeatCount": len(due)}
