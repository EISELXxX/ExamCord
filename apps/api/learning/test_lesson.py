from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TestCase

from . import models as m
from .lesson import lesson_checklist, lesson_data, student_lesson
from .test_publication import ReleaseFixture


BODY = """## Цикл
**Правило**

:::exercise Сумма
Чему равно `sum(range(3))`?
:::solution
0 + 1 + 2 = 3
:::
:::book 77-83 https://books.example.edu/grade8.pdf 8 класс · 2021
"""


class LessonParserTests(SimpleTestCase):
    def test_markdown_and_entries(self):
        data = lesson_data(BODY)
        self.assertEqual(data["body"], "## Цикл\n**Правило**")
        self.assertEqual(data["exercises"][0]["solution"], "0 + 1 + 2 = 3")
        self.assertEqual(data["books"], [dict(title="8 класс · 2021", chapter="Цикл", first=77, last=83,
                                               href="https://books.example.edu/grade8.pdf#page=77")])
        self.assertEqual(lesson_data("Прежний текст")["body"], "Прежний текст")
        fenced = "```python\n:::book 1 file:///x.pdf T\n```"
        self.assertEqual(lesson_data(fenced)["body"], fenced)
        self.assertEqual(student_lesson(":::legacy")["body"], ":::legacy")

    def test_refuses_incomplete_materials_and_ambiguous_locations(self):
        for bad in [":::exercise title\nQ\n:::", ":::exercise X\nQ\n:::solution\nA",
                    ":::book 0 https://a.test/x.pdf T", ":::book 9-1 https://a.test/x.pdf T",
                    ":::book 1 file:///private.pdf T", ":::book 1 javascript:bad T",
                    ":::book 1 https://a.test/x.pdf#page=2 T", ":::book 3 https://a.test/ T"]:
            with self.subTest(bad=bad), self.assertRaises(ValidationError):
                lesson_data("## A\nB\n"+bad)


class StudentLessonTests(ReleaseFixture, TestCase):
    def test_full_test_uses_twenty_distinct_questions_and_quiz_stays_short(self):
        from .assessment import practice_questions

        self.initial()
        with m._publication_writes():
            for mode in ("test", "quiz"):
                for index in range(21):
                    q = self.question.copy()
                    q.pop("skill")
                    q.update(mode=mode, text=f"{mode} {index}", family=f"{mode}-{index}")
                    m.Question.objects.create(topic=self.topic, skill_id=self.skill, **q)
        for mode, count in (("test", 20), ("quiz", 5)):
            rows = practice_questions(self.topic, mode)
            self.assertEqual(len(rows), count)
            self.assertEqual(len({row["id"] for row in rows}), count)

    def test_revision_checklist_and_scope(self):
        self.lesson["body"] = BODY
        lesson = self.approve(self.save("topic", self.lesson))
        self.assertEqual(dict(lesson_checklist(self.topic, [lesson]))["Задания"], 1)
        user, _ = m.BetaAccess.issue("Test", "infomat")
        self.client.force_login(user.user)
        def catalog():
            return self.client.get("/api/v1/state/").json()["topics"]
        self.assertEqual(catalog(), [])
        self.publish(lesson)
        topic, = catalog()
        self.assertEqual(topic["books"][0]["first"], 77)
        self.assertEqual(topic["exercises"][0]["chapter"], "Цикл")
        self.assertNotIn(":::solution", topic["body"])
        other, _ = m.BetaAccess.issue("Other", "chem_bio")
        self.client.force_login(other.user)
        self.assertEqual(catalog(), [])
        self.assertNotContains(self.client.get("/api/v1/state/"), "grade8.pdf")

    def test_approval_checks_markup(self):
        self.lesson["body"] = BODY.replace("77-83", "77-2")
        with self.assertRaises(ValidationError):
            self.approve(self.save("topic", self.lesson))
