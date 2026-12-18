import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Topic } from "./api";
import { LessonMaterials } from "./LessonMaterials";
import { readerSections } from "./InfoReader";

const body = [
  "## Программа",
  "### Цикл `for`",
  "```python",
  "### комментарий к коду",
  "> **Главное.** пример в коде",
  "```",
  "> **Главное.** Правая граница `range` исключена.",
  "## Строки",
  "### Срезы",
  "> **Главное.** Следи за шагом.",
].join("\n");

it("ignores code comments when indexing headings and matches the correct summary", () => {
  expect(readerSections(body)).toEqual([
    {index: 0, title:"Программа", headings:["Цикл for"], recap:"Правая граница `range` исключена."},
    {index: 1, title:"Строки", headings:["Срезы"], recap:"Следи за шагом."},
  ]);
});

function lesson(subject: string, text = body) {
  const topic: Topic = {
    id: 1, subject, title: "Тема", section: "Раздел", code: "example", body: text,
    description: "", cards: [], quizCount: 0, testCount: 0,
    exercises: ["Программа", "Строки"].map(chapter => ({
      chapter, title: "Пример", prompt: "Вопрос", solution: "Скрытый ответ",
    })),
  };
  return renderToStaticMarkup(<LessonMaterials topic={topic}>{null}</LessonMaterials>);
}

it("offers the short view for complete informatics lessons only", () => {
  const html = lesson("informatics");
  expect(html).toContain("Кратко");
  expect(html).toContain("Поиск по заголовкам");
  expect(html).not.toContain("Скрытый ответ");
  expect(lesson("informatics", body.split("> **Главное.** Следи")[0])).not.toContain("Кратко");
  expect(lesson("kazakhstan-history")).not.toContain("ir-bar");
});
