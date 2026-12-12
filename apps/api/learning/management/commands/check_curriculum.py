from django.core.management.base import BaseCommand, CommandError
from django.db.models import F

from learning.curriculum_2026 import PILOT_SKILLS, SOURCE_HASH, SOURCE_URL, UNITS
from learning.models import CurriculumVersion, Flashcard, Question, Skill


class Command(BaseCommand):
    help = "Проверить обязательные коды НЦТ, предметы и навыки. Содержание уроков не выводится."

    def handle(self, **options):
        version = CurriculumVersion.objects.filter(subject_id="informatics", code="2026", status="active").first()
        if not version or version.source_hash != SOURCE_HASH or version.source_url != SOURCE_URL:
            raise CommandError("Проверьте действующую программу информатики 2026 и источник НЦТ.")
        rows = {u.official_code: u for u in version.units.select_related("topic").prefetch_related("topic__skills")}
        invalid = set(rows) ^ set(UNITS)
        for number, (section, code, _) in UNITS.items():
            unit = rows.get(number)
            if not unit or not unit.required or unit.section_code != section or (
                unit.topic.subject_id != version.subject_id or unit.topic.code != code
            ):
                invalid.add(number)
            elif not set(PILOT_SKILLS.get(number, {})).issubset(s.code for s in unit.topic.skills.all()):
                invalid.add(number)
        if invalid:
            raise CommandError("Отсутствуют или неверно связаны позиции НЦТ " + ", ".join(sorted(invalid)))
        if Skill.objects.exclude(topic__subject_id=F("subject_id")).exists():
            raise CommandError("Предмет навыка не совпадает с темой.")
        for model in (Flashcard, Question):
            if model.objects.filter(skill__isnull=False).exclude(topic_id=F("skill__topic_id")).exists():
                raise CommandError(f"Навык не соответствует теме материала {model._meta.verbose_name}.")
        published = sum(bool(u.topic.published and u.topic.body.strip()) for u in rows.values())
        return f"Информатика 2026 · структура {len(rows)}/13 · опубликовано конспектов {published}/13."
