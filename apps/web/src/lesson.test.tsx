import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { expect, it } from "vitest";
import { blank, type Topic } from "./api";
import { LessonPage } from "./Learning";

const noop = () => {};
const topic: Topic = {
  subject: "informatics",
  code: "logic",
  id: 4,
  title: "Логика",
  section: "Раздел",
  description: "",
  body: "Ясное объяснение",
  quizCount: 5,
  testCount: 10,
  cards: [{ id: 1, front: "Вопрос", back: "Ответ" }],
  exercises: [
    {
      title: "Сравни",
      chapter: "Логика",
      prompt: "Реши",
      solution: "Скрытое решение",
    },
  ],
  books: [
    {
      title: "Учебник",
      chapter: "Логика",
      first: 4,
      last: 5,
      href: "https://example.org/book.pdf#page=4",
    },
  ],
};
function lesson(data: Topic) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/lesson/4"]}>
      <Routes>
        <Route
          path="/lesson/:id"
          element={
            <LessonPage
              state={{ ...blank, topics: [data] }}
              login={noop}
              toast={noop}
              update={noop}
              refresh={async () => {}}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}
it("offers all six parts without showing the solution on initial load", () => {
  const html = lesson(topic);
  for (const s of [
    "Конспект",
    "Задания",
    "Учебники",
    "/cards/4",
    "/play/quiz/4",
    "/play/test/4",
    "Ясное объяснение",
  ])
    expect(html).toContain(s);
  expect(html).not.toContain("Скрытое решение");
});
it("can read old offline lessons without supplements or empty navigation", () => {
  const html = lesson({ ...topic, exercises: undefined, books: undefined });
  expect(html).toContain("Ясное объяснение");
  expect(html).not.toContain("Материалы темы");
});

it("links lesson chapters to practice and references only for matching sections", () => {
  const two = {
    ...topic,
    body: "## Логика\nПример\n## Схемы\nОписание",
    exercises: [
      ...(topic.exercises ?? []),
      {
        title: "Сравни",
        chapter: "Схемы",
        prompt: "Вычисли",
        solution: "Результат",
      },
    ],
  };
  expect(lesson(two)).toContain("2. Схемы");
  expect(lesson({ ...two, body: "Без разделов" })).not.toContain(
    "lesson-picker",
  );
});

it("shows three fixed choices and a separate test", () => {
  const html = lesson({...topic, quizCount:15})
  expect(html).toContain('/play/quiz/4?form=2')
  expect(html).toContain('/play/quiz/4?form=3')
  expect(html).toContain('/play/test/4')
  expect(html).not.toContain('?form=4')
})

it('links every published variant including short tail sets', () => {
  const html = lesson({...topic, quizCount:19,testCount:23,forms:{quiz:[5,5,5,4],test:[10,7,6]}})
  expect(html).toContain('/play/quiz/4?form=4')
  expect(html).toContain('/play/test/4?form=3')
  expect(html).not.toContain('/play/test/4?form=4')
})
