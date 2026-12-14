"""Explicit, local-only appointment of ENTcord's content editor."""
from django.contrib.auth.models import Permission, User
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email
from django.db import connection, transaction

from learning.models import BetaAccess, LocalSetup


EDITOR_PERMISSIONS = {
    (model, f"{action}_{model}")
    for model in ("topic", "flashcard", "question")
    for action in ("view", "add", "change")
}


class Command(BaseCommand):
    help = "Проверить почтовый аккаунт ENTcord и при явном подтверждении назначить редактора материалов."

    def add_arguments(self, parser):
        parser.add_argument("--email", required=True, help="Почта существующего аккаунта владельца")
        parser.add_argument("--user-id", type=int, help="Числовой ID из предварительной проверки")
        parser.add_argument("--apply", action="store_true", help="Подтвердить назначение по почте и ID")

    def handle(self, *args, email, user_id, apply, **options):
        if connection.vendor != "sqlite" and connection.settings_dict["HOST"] not in (
            "localhost", "127.0.0.1", "::1",
        ):
            raise CommandError("Команда доступна только для локальной базы ENTcord.")
        if apply and user_id is None:
            raise CommandError("Для назначения укажите --user-id из предварительной проверки.")
        email = email.strip().casefold()
        try:
            validate_email(email)
        except ValidationError as exc:
            raise CommandError("Проверьте адрес электронной почты.") from exc

        return self.appoint(email, user_id, apply)

    @transaction.atomic
    def appoint(self, email, user_id, apply):
        candidates = User.objects.select_for_update().filter(email__iexact=email)
        try:
            user = candidates.get()
        except User.DoesNotExist as exc:
            raise CommandError("Аккаунт не найден. Сначала зарегистрируйтесь в ENTcord по почте.") from exc
        except User.MultipleObjectsReturned as exc:
            raise CommandError("Для этой почты найдено несколько аккаунтов. Назначение отменено.") from exc
        if user_id is not None and user.pk != user_id:
            raise CommandError("Почта и ID относятся к разным аккаунтам.")
        if BetaAccess.objects.filter(user=user).exists():
            raise CommandError("Бета-профиль не может стать редактором.")
        if not user.is_active or not user.has_usable_password() or user.username != email:
            raise CommandError("Требуется активный аккаунт ENTcord с входом по указанной почте и паролю.")
        if user.is_superuser or user.groups.exists():
            raise CommandError("У аккаунта уже есть административные или групповые права.")

        permissions = {
            perm.pk for perm in Permission.objects.filter(
                content_type__app_label="learning",
            ).select_related("content_type")
            if (perm.content_type.model, perm.codename) in EDITOR_PERMISSIONS
        }
        if len(permissions) != len(EDITOR_PERMISSIONS):
            raise CommandError("Не все права редактора доступны. Проверьте миграции.")

        # Competing appointments serialize on the same unique row. A rejected
        # appointment rolls back any new marker along with the permission writes.
        slots = LocalSetup.objects.select_for_update()
        if apply:
            slot, created = slots.get_or_create(pk=1, defaults={"owner": user})
        else:
            slot, created = slots.filter(pk=1).first(), False
        if slot is not None and slot.owner_id != user.pk:
            raise CommandError("Место владельца уже занято. Переназначение запрещено.")
        if User.objects.filter(is_staff=True).exclude(pk=user.pk).exists():
            raise CommandError("У другого аккаунта уже есть доступ к администрированию.")

        existing = set(user.user_permissions.values_list("pk", flat=True))
        if user.is_staff and existing == permissions and slot is not None and not created:
            return f"Редактор уже назначен (ID {user.pk}). Изменений нет."
        if user.is_staff or existing:
            raise CommandError("У аккаунта уже есть особые права. Автоматически менять их нельзя.")
        if not apply:
            return f"Подходит аккаунт ID {user.pk}. Изменений нет. Для назначения добавьте --user-id {user.pk} --apply."

        user.user_permissions.add(*permissions)
        user.is_staff = True
        user.save(update_fields=["is_staff"])
        return f"Назначен редактор материалов (ID {user.pk})."
