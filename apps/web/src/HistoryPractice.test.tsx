import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it } from "vitest";
import { blank, type State, type Topic } from "./api";
import { LessonPage, PlayPage } from "./Learning";
import {
  HistoryDates,
  HistoryQuestion,
  MatchChoices,
  historyCode,
} from "./HistoryPractice";

const topic: Topic = {
  id: 10,
  code: "KZH-P1",
  title: "Стоянки",
  description: "",
  body: "## Первый раздел\n\nТекст урока.",
  subject: historyCode,
  section: "Древний мир",
  quizCount: 30,
  testCount: 60,
  cards: [{ id: 12, front: "Вопрос", back: "Ответ" }],
  forms: { quiz: [5, 5, 5, 5, 5, 5], test: [20, 20, 20] },
};
const state: State = {
  ...blank,
  topics: [topic, { ...topic, id: 11, code: "KZH-P2", title: "Орудия" }],
  historyDateForms: [1, 2, 10],
  user: {
    id: 5,
    name: "Тест",
    email: "",
    beta: true,
    staff: false,
    track: "chem_bio",
    course: { subject: historyCode, expiresAt: null },
  },
};
const noop = () => {};
const props = {
  state,
  login: noop,
  update: noop,
  toast: noop,
  refresh: async () => {},
};
it("keeps period links, flashcards, and the authored quizzes and passages in one lesson", () => {
  const page = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/lesson/10?practice=1"]}>
      <Routes>
        <Route path="/lesson/:id" element={<LessonPage {...props} />} />
      </Routes>
    </MemoryRouter>,
  );
  for (const text of [
    "Хронология",
    "Найди пары",
    "Связи и выводы",
    "Работа с текстом",
    "/lesson/11",
    "/learn?period=",
    "/cards/10",
    "/play/test/10?form=3",
    "/play/quiz/10?form=6",
  ])
    expect(page).toContain(text);
});
it("limits the date trainer to the available history rounds and opens it without a topic", () => {
  const page = renderToStaticMarkup(
    <MemoryRouter>
      <HistoryDates state={state} />
    </MemoryRouter>,
  );
  expect(page).toContain("91–100");
  expect(page).toContain("/play/quiz?form=10");
  expect(page).not.toContain("/play/quiz?form=3");
  expect(
    renderToStaticMarkup(
      <MemoryRouter>
        <HistoryDates state={{ ...state, user: null }} />
      </MemoryRouter>,
    ),
  ).toBe("");
  const intro = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/play/quiz?form=2"]}>
      <Routes>
        <Route path="/play/:mode/:id?" element={<PlayPage {...props} />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(intro).toContain("100 дат · 11–20");
  expect(intro).toContain("Начать");
});
it("preserves the row order, gaps and full matching answers", () => {
  const question = {
    id: 5,
    kind: "context" as const,
    text: "Заполни пропуск.",
    options: [],
    context:
      "Учебная таблица. Тема\nЗаголовок  /  Пояснение\n1. Стоянка  /  ▢\n2. ▢  /  Древнее жилище",
  };
  const table = renderToStaticMarkup(<HistoryQuestion question={question} />);
  expect(table).toContain("<table>");
  expect(table.match(/class="kz-gap"/g)).toHaveLength(2);
  const q = {
    ...question,
    kind: "matching" as const,
    pairs: ["А", "Б"],
    options: [
      { id: "2", text: "Каменный век" },
      { id: "1", text: "Бронзовый век" },
    ],
  };
  const choices = renderToStaticMarkup(
    <MatchChoices
      q={q}
      answer={["2", "1"]}
      choose={noop}
      correct={["1", "1"]}
      disabled
    />,
  );
  expect(choices).toContain("Каменный век");
  expect(choices.match(/data-mark="right"/g)).toHaveLength(2);
  expect(choices.match(/data-mark="wrong"/g)).toHaveLength(1);
});
