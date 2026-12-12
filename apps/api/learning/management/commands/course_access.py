"""Local operator action. There is deliberately no student API to grant a course."""
from datetime import timedelta

from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction
from django.utils import timezone

from learning.access import COURSE, TRACK_SUBJECTS, track_for
from learning.models import StudentTrack, Subject, SubjectAccess


class Command(BaseCommand):
    help = "Проверить, выдать или отозвать доступ к курсу. Без --apply изменений нет."

    def add_arguments(self, parser):
        parser.add_argument("--action", choices=["grant", "revoke"], required=True)
        parser.add_argument("--user-id", type=int, help="Числовой ID кабинета, требуется для записи")
        parser.add_argument("--email", help="Почта для поиска и сверки обычного аккаунта")
        parser.add_argument("--track", choices=TRACK_SUBJECTS, help="Назначение для нового аккаунта")
        parser.add_argument("--subject", required=True)
        parser.add_argument("--days", type=int, help="Срок действия в днях от текущего момента")
        parser.add_argument("--apply", action="store_true")

    @transaction.atomic
    def handle(self, *, action, user_id, email, track, subject, days, apply, **options):
        if connection.vendor != "sqlite" and connection.settings_dict["HOST"] not in ("localhost", "127.0.0.1", "::1"):
            raise CommandError("Допускается только локальная база Orbit.")
        if not user_id and (apply or not email or not email.strip()):
            raise CommandError("Укажите почту для поиска или --user-id для подтверждения.")
        users = User.objects.select_for_update()
        if user_id:
            users = users.filter(pk=user_id)
        if email:
            users = users.filter(email__iexact=email.strip())
        try:
            user = users.get()
        except (User.DoesNotExist, User.MultipleObjectsReturned) as error:
            raise CommandError("Не найден единственный подходящий кабинет.") from error

        grants = user.subject_access.filter(subject_id=subject)
        if action == "revoke":
            if days is not None or track or not grants.exists():
                raise CommandError("Для отзыва укажите существующее право без срока и направления.")
            if apply:
                grants.update(status="revoked")
            description = f"Отзыв доступа к {subject}"
        else:
            assigned = track_for(user)
            if not user.is_active or not (assigned or user.has_usable_password()):
                raise CommandError("Нужен действующий аккаунт.")
            if assigned and track and assigned != track:
                raise CommandError("Пара уже назначена. Менять её этой командой нельзя.")
            track = assigned or track
            if subject != COURSE or subject not in TRACK_SUBJECTS.get(track, ()):
                raise CommandError("Проверьте направление и предмет.")
            if not Subject.objects.filter(pk=subject, available=True, curricula__status="active").exists():
                raise CommandError("Курс по этому предмету пока закрыт.")
            if days is not None and not 1 <= days <= 3650:
                raise CommandError("Укажите от 1 до 3650 дней или опустите срок для бессрочного доступа.")
            if apply:
                if not assigned:
                    StudentTrack.objects.create(user=user, track=track)
                now = timezone.now()
                grants.update_or_create(user=user, subject_id=subject, defaults={
                    "source": "invite", "status": "active", "starts_at": now,
                    "expires_at": now + timedelta(days=days) if days else None,
                })
            duration = f"на {days} дн." if days else "без ограничения срока"
            description = f"Доступ к {subject} ({track}) {duration}"

        result = "Применено." if apply else f"Изменений нет. Для записи добавьте --user-id {user.pk} --apply."
        return f"{description} · ID {user.pk}. {result}"
