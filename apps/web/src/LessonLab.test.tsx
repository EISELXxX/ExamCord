import { describesCellAnchors, spreadsheetText } from "./spreadsheetText";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BoardLab, RadixLab } from "./LessonLab";
import { diagramText } from "./StudyFigure";

it("shows one octet and a loose pencil before the learner changes the base", () => {
  const markup = renderToStaticMarkup(<RadixLab />);
  expect(markup.match(/<i>/g)).toHaveLength(9);
  expect(markup).toContain("11<sub>8</sub>");
  expect(markup).toContain("9 = 1 × 8 + 1");
});
it("ships an offline board photo with labelled hotspots and credit", () => {
  const markup = renderToStaticMarkup(<BoardLab />);
  expect(markup.match(/aria-pressed=/g)).toHaveLength(3);
  expect(markup).toContain("/orbit-board.webp");
  expect(markup).toContain("Leon Brooks");
});
it("keeps the plain reading view free of interactive markup", () => {
  expect(diagramText("~~~orbit-radix\nКарандаши\n~~~").trim()).toBe(
    "Карандаши",
  );
  expect(diagramText("~~~orbit-board\nПлата\n~~~").trim()).toBe("Плата");
});

it("preserves anchored cells in prose, without touching code or math", () => {
  expect(spreadsheetText("В A1 =C$1*$A3 и $B$4.")).toBe(
    "В A1 `=C$1*$A3` и `$B$4`.",
  );
  const same = '`=$A1` и $x^2$ и $A1$\n```orbit\n{"title":"$B$2"}\n```';
  expect(spreadsheetText(same)).toBe(same);
});

it("keeps bold formulas in Excel solutions intact", () => {
  expect(spreadsheetText("**=$A3*$B$1** и F2=$A2*$B$1.")).toBe(
    "**`=$A3*$B$1`** и `F2=$A2*$B$1`.",
  );
});

it("recognises a literal dollar sign when describing anchored references", () => {
  expect(describesCellAnchors("Знаки$ неизвестны. Получили =$B2+D$2.")).toBe(
    true,
  );
  expect(describesCellAnchors("Знак $ перед A фиксирует столбец A")).toBe(true);
  expect(describesCellAnchors("Сравни $x$ и $y$.")).toBe(false);
});
