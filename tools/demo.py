"""Run a disposable ENTcord instance. No connection to the local PostgreSQL service."""
import argparse
import os
from pathlib import Path
import secrets
import sys
from tempfile import TemporaryDirectory
from wsgiref.simple_server import make_server

ROOT = Path(__file__).resolve().parents[1]

# Synthetic fixtures for this code sample. No external books, account or exam data.
LESSON = """## Как прочитать двоичное число

Представь четыре лампочки. Если горит первая справа, получаешь одно очко.
Каждая следующая слева даёт вдвое больше. Как набрать **13 очков**?

| Цена лампочки | 8 | 4 | 2 | 1 |
| --- | --- | --- | --- | --- |
| Горит? | да | да | нет | да |
| Запись | 1 | 1 | 0 | 1 |

Включи лампочки на 8, 4 и 1 очко. Сумма равна 13. Запиши единицу за каждую
включённую лампочку и ноль за выключенную. Получится **1101₂**. Маленькая
двойка справа показывает основание системы счисления.

:::exercise Одна лампочка погасла
На табло было 1101₂. Счёт упал до 9. Какая лампочка погасла?
:::solution
Потеряли 13 − 9 = 4 очка. Погасла лампочка с весом 4. Осталось 1001₂.
:::

## Зачем оставлять ноль

Убери ноль из середины 1101₂. Получится 111₂, то есть 4 + 2 + 1 = 7.
У двух левых единиц изменились веса. А вот ноль **слева** ничего не меняет.
В записях 0111₂ и 111₂ единицы занимают одни и те же места от правого края.

:::exercise Две свободные позиции
Как получить 10 очков, если можно включить ровно две лампочки?
:::solution
8 + 2 = 10. Веса 4 и 1 пропускаем. Получаем 1010₂.
:::

## Что будет после 1111₂

Четыре горящие лампочки дают 8 + 4 + 2 + 1 = 15 очков. Чтобы записать 16,
понадобится пятая лампочка с весом 16. Включи только её. Получится **10000₂**.

:::exercise Следующее число
Как записать 17, если пятая лампочка уже горит?
:::solution
Добавь одно очко в крайнем правом разряде. Получится 10001₂.
:::
"""

CARDS = [
    ("С какого края считают веса целого двоичного числа?", "Справа налево, начиная с 1. Дальше идут 2, 4, 8 и 16."),
    ("Чему равно 101₂?", "5. Складываем 4 и 1, пропускаем 2."),
    ("Как записать 9 четырьмя битами?", "1001₂. Включены только 8 и 1."),
    ("Чем различаются 011₂ и 11₂ по значению?", "Обе записи дают 3. Нули перед первой единицей не влияют на сумму."),
    ("Какой максимум можно записать четырьмя битами без знака?", "15. У числа 1111₂ заняты все четыре разряда."),
    ("Что произойдёт с целым числом, если приписать справа ноль?", "Оно удвоится. Каждый разряд сместится влево на одно место."),
]


def seed():
    from django.db import connection, transaction
    from learning import models as m

    if connection.vendor != "sqlite" or m.Topic.objects.filter(published=True).exists():
        raise RuntimeError("The demo requires a fresh SQLite database.")
    with transaction.atomic(), m._publication_writes():
        topic = m.Topic.objects.get(code="number-systems", subject_id="informatics")
        topic.description = "Как записать 13 четырьмя лампочками и почему нельзя пропускать нули."
        topic.body, topic.published = LESSON, True
        topic.save()
        weight = m.Skill.objects.get(topic=topic, code="place-value")
        convert = m.Skill.objects.get(topic=topic, code="base-conversion")
        for front, back in CARDS:
            m.Flashcard.objects.create(topic=topic, published=True, skill=weight, front=front, back=back)
        for i, n in enumerate((11, 6, 14, 9, 17, 5, 10, 7, 12, 19, 18, 15, 21, 13, 22)):
            reverse = i % 2
            choices = [n, n ^ 1, n ^ 2, n ^ 4]
            slot = (i * 3 + 1) % 4
            choices[0], choices[slot] = choices[slot], choices[0]
            terms = " + ".join(str(2**k) for k in reversed(range(n.bit_length())) if n & (1 << k))
            m.Question.objects.create(
                topic=topic, published=True, skill=convert if reverse else weight,
                mode="quiz" if i < 5 else "test", family=f"demo-binary-{n}",
                text=(f"Как записать число {n} в двоичной системе?" if reverse else
                      f"Сколько очков показывает табло {n:b}₂?"),
                options=[{"id": key, "text": f"{v:b}₂" if reverse else str(v)}
                         for key, v in zip("ABCD", choices)],
                correct=["ABCD"[slot]], explanation=f"Складываем веса включённых лампочек. {n:b}₂ = {terms} = {n}.",
            )
        beta, code = m.BetaAccess.issue("Демо", "infomat")
        m.StudySettings.objects.update_or_create(
            user=beta.user, defaults={"intake": {"skipped": True, "track": "infomat"}, "selected_id": "informatics"})
    return code


def check(code):
    from django.test import Client
    from learning.models import Review

    client = Client(HTTP_HOST="localhost", enforce_csrf_checks=True)
    client.get("/api/v1/state/")
    session = ""

    def post(path, **data):
        result = client.post(f"/api/v1/{path}/", data, content_type="application/json",
                             HTTP_X_CSRFTOKEN=client.cookies["csrftoken"].value,
                             HTTP_X_ORBIT_SESSION=session)
        if result.status_code != 200:
            raise RuntimeError(f"{path} returned {result.status_code}")
        return result.json()

    state = post("auth/beta", code=code)
    session = state["user"]["session"]
    topic, = state["topics"]
    assert len(topic["cards"]) == 6 and len(topic["exercises"]) == 3
    assert client.get("/api/v1/books/").status_code == 404
    post("read", topicId=topic["id"])
    for _ in range(2):
        post("review", cardId=topic["cards"][0]["id"], rating=3, eventId="retry-demo")
    assert Review.objects.count() == 1
    for mode, count in (("quiz", 5), ("test", 10)):
        run = post("attempts/start", topicId=topic["id"], mode=mode)
        assert len(run["questions"]) == count
        for q in run["questions"]:
            assert "correct" not in q
            # Solve the rendered prompt independently of the fixture's answer key.
            number, = [word.rstrip("?") for word in q["text"].split() if word[0].isdigit()]
            expected = str(int(number[:-1], 2)) if number.endswith("₂") else f"{int(number):b}₂"
            choice, = [o["id"] for o in q["options"] if o["text"] == expected]
            saved = post("attempts/answer", attemptId=run["id"], questionId=q["id"], answer=[choice])
            assert ("feedback" in saved) == (mode == "quiz")
        result = post("attempts/finish", attemptId=run["id"])
        assert result["score"] == result["maxScore"] == count
    print("Demo OK: login, lesson, isolated library, review retry, quiz and test.")


def run(directory, check_only):
    sys.path.insert(0, str(ROOT / "apps/api"))
    os.environ["DJANGO_SETTINGS_MODULE"] = "ent.settings"
    os.environ["DJANGO_SECRET_KEY"] = secrets.token_urlsafe(48)
    import django
    from ent import settings

    settings.DEBUG = settings.FULL_EXAM_ENABLED = False
    settings.SESSION_COOKIE_NAME = "entcord_demo"
    settings.INGEST_ROOT = directory / "ingest"
    settings.BOOKS_ROOT = directory / "books"
    settings.DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": directory / "demo.sqlite3"}}
    if not check_only and not (settings.DIST_DIR / "index.html").is_file():
        raise SystemExit("Build the web app first with npm ci and npm run build.")
    django.setup()
    from django.core.management import call_command
    from django.core.wsgi import get_wsgi_application
    from django.db import connections

    try:
        call_command("migrate", interactive=False, verbosity=0)
        code = seed()
        if check_only:
            return check(code)
        with make_server("127.0.0.1", 0, get_wsgi_application()) as server:
            print(f"ENTcord demo: http://127.0.0.1:{server.server_port}/")
            print(f"Beta ID: {code}  (Ctrl+C to stop and discard this demo)", flush=True)
            server.serve_forever()
    finally:
        connections.close_all()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Exercise the demo API and exit.")
    args = parser.parse_args()
    try:
        with TemporaryDirectory(prefix="entcord-") as folder:
            run(Path(folder), args.check)
    except KeyboardInterrupt:
        pass
