"""Append score adjustments without changing an attempt's questions or submitted answers."""
from django.db import connection, transaction
from django.utils import timezone

from . import assessment
from .models import Attempt, PublicationItem, Question, ResultCorrection, _publication_writes


def _apply(attempt, item):
    revision = item.revision
    q = next((q for q in attempt.questions if q["id"] == revision.object_id), None)
    if not q or "revision" not in q or q["revision"] >= revision.version:
        return
    # Do not carry an amended key across a different problem or option set.
    if any(q.get(k) != revision.data.get(k) for k in ("kind", "text", "context", "options", "pairs")):
        return
    if ResultCorrection.objects.filter(attempt=attempt, item=item).exists():
        return
    result = assessment.result(attempt)
    old = next(x for x in result["items"] if x["id"] == q["id"])
    score = assessment.points(q["kind"], revision.data["correct"], old["answer"])
    ResultCorrection.objects.create(
        attempt=attempt, item=item, original_score=result.get("originalScore", result["score"]),
        previous_score=result["score"], adjusted_score=result["score"] - old["score"] + score, item_score=score,
    )


def apply_key(item):
    """Called with the question locked by publish. In-progress attempts are handled at finish."""
    attempts = Attempt.objects.filter(subject_id=item.publication.subject_id, finished_at__isnull=False)
    if connection.vendor == "postgresql":
        attempts = attempts.filter(questions__contains=[{"id": item.revision.object_id}])
    for attempt in attempts.order_by("pk").select_for_update().iterator(chunk_size=100):
        _apply(attempt, item)


@transaction.atomic
def finalize(attempt, when=None):
    # Both paths lock questions in ascending order before touching attempts.
    ids = [q["id"] for q in attempt.questions]
    list(Question.objects.select_for_update().filter(pk__in=ids).order_by("pk").values_list("pk", flat=True))
    row = Attempt.objects.select_for_update().get(pk=attempt.pk)
    if row.finished_at is None:
        when = when or timezone.now()
        row.finished_at = min(when, row.deadline) if row.deadline else when
        row.outcome = assessment.freeze(row)
        row.save(update_fields=["finished_at", "outcome"])
        fixes = PublicationItem.objects.filter(
            operation="key", revision__object_id__in=ids, publication__subject_id=row.subject_id,
        ).select_related("revision").order_by("pk")
        with _publication_writes():
            for item in fixes:
                _apply(row, item)
    return row
