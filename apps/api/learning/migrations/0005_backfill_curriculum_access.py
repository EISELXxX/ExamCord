"""One-way upgrade. Roll back using a verified C0 backup, never by deleting course rows."""
from django.contrib.auth.hashers import is_password_usable
from django.db import migrations
from django.db.models import CharField, F, Value
from django.db.models.functions import Cast, Concat

from learning.curriculum_2026 import PILOT_SKILLS, SECTIONS, SOURCE_HASH, SOURCE_URL, UNITS


SUBJECTS = {
    "informatics": "Информатика", "mathematics": "Математика", "law": "Основы права",
    "world-history": "Всемирная история", "chemistry": "Химия", "biology": "Биология",
    "geography": "География", "kazakhstan-history": "История Казахстана",
}


def backfill(apps, schema_editor):
    db = schema_editor.connection.alias

    def rows(name):
        return apps.get_model("learning", name).objects.using(db)

    for code, title in SUBJECTS.items():
        rows("Subject").create(code=code, title=title, available=(code == "informatics"))
    program = rows("CurriculumVersion").create(
        subject_id="informatics", code="2026", status="active", source_url=SOURCE_URL, source_hash=SOURCE_HASH,
    )

    # C0 shipped one single-subject course. Never infer official codes from mutable titles.
    rows("Topic").update(legacy=True, subject_id="informatics",
                         code=Concat(Value("legacy-"), Cast(F("pk"), CharField())))
    rows("Attempt").update(subject_id="informatics")
    for number, (section, code, title) in UNITS.items():
        topic = rows("Topic").create(subject_id="informatics", code=code, title=title,
                                     section=SECTIONS[section], position=int(number), published=False)
        rows("CurriculumUnit").create(version=program, official_code=number, section_code=section, topic=topic)
        for skill, label in PILOT_SKILLS.get(number, {}).items():
            rows("Skill").create(subject_id="informatics", topic=topic, code=skill, title=label)

    # Preserve the old distinction at the upgrade boundary only. No runtime password fallback.
    beta = dict(rows("BetaAccess").values_list("user_id", "track"))
    users = apps.get_model("auth", "User").objects.using(db)
    for user_id, password in users.values_list("pk", "password").iterator():
        if user_id in beta:
            if beta[user_id] != "infomat":
                continue
        elif is_password_usable(password):
            rows("StudentTrack").create(user_id=user_id, track="infomat")
        else:
            continue
        rows("SubjectAccess").create(user_id=user_id, subject_id="informatics", source="legacy")

    actual = dict(rows("CurriculumUnit").filter(version=program, required=True,
                                               topic__subject_id="informatics").values_list(
        "official_code", "topic__code"))
    if (set(actual) != {f"{n:02d}" for n in range(1, 14)} or
            actual != {k: v[1] for k, v in UNITS.items()} or
            rows("Topic").filter(subject_id__isnull=True).exists() or
            rows("Topic").filter(code__isnull=True).exists() or
            rows("Attempt").filter(subject_id__isnull=True).exists()):
        raise RuntimeError("Не удалось проверить целостность данных C1.")


class Migration(migrations.Migration):
    dependencies = [("learning", "0004_expand_curriculum_access")]
    operations = [migrations.RunPython(backfill)]
