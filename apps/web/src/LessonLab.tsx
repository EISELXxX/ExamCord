import { useState } from "react";
import { ru as t } from "./learning.ru";
import {
  ChevronDown,
  FlaskConical,
  TriangleAlert,
  PencilLine,
} from "lucide-react";
import type { Components } from "react-markdown";
import "./lesson-lab.css";

export const LessonParagraph: Components["p"] = ({ node, children }) => {
  const head = node?.children[0];
  const first =
    head?.type === "element" && head.tagName === "strong"
      ? head.children[0]
      : null;
  const label = first?.type === "text" ? first.value : "";
  if (/^Ответ( для (проверки|сверки)| отдельно)?[.:]$/.test(label))
    return (
      <details className="learn-reveal">
        <summary>
          {t.revealCheck}
          <ChevronDown size={17} />
        </summary>
        <p>{children}</p>
      </details>
    );
  const warning = /^(Типичная ошибка|Частая ошибка|Ловушка)[.:]/.test(label);
  if (
    warning ||
    /^(Самостоятельно|Самопроверка|Самостоятельный вопрос|Задача для проверки|Дополнительный вопрос)[.:]/.test(
      label,
    )
  )
    return (
      <div className={"learn-prompt" + (warning ? " is-warning" : "")}>
        {warning ? <TriangleAlert size={20} /> : <PencilLine size={19} />}
        <p>{children}</p>
      </div>
    );
  return <p>{children}</p>;
};

export function RadixLab() {
  const [n, set] = useState(9),
    [base, change] = useState(8);
  const group = Math.floor(n / base);
  return (
    <figure className="radix-lab">
      <figcaption>
        <FlaskConical size={19} />
        {t.radixTitle}
      </figcaption>
      <div className="radix-bar" role="group" aria-label={t.radixSize}>
        <span>{t.radixGroup}</span>
        {[2, 8, 10, 16].map((b) => (
          <button
            type="button"
            key={b}
            aria-pressed={base === b}
            onClick={() => change(b)}
          >
            {b}
          </button>
        ))}
      </div>
      <div className="radix-pens" aria-hidden>
        {Array.from({ length: group + (n % base ? 1 : 0) }, (_, i) => (
          <div key={i} className={i < group ? "bundle" : "loose"}>
            {Array.from({ length: i < group ? base : n % base }, (_, j) => (
              <i key={j} />
            ))}
          </div>
        ))}
      </div>
      <label>
        <span>{t.radixAmount}</span>
        <input
          type="range"
          min="1"
          max="24"
          value={n}
          onChange={(e) => set(Number(e.target.value))}
        />
        <b>{n}</b>
      </label>
      <output aria-live="polite">
        <span>
          {n} = {group} × {base} + {n % base}
        </span>
        <strong
          aria-label={
            t.radixResult +
            " " +
            n.toString(base).toUpperCase() +
            ", " +
            t.radixSize +
            " " +
            base
          }
        >
          {n.toString(base).toUpperCase()}
          <sub>{base}</sub>
        </strong>
      </output>
      {base === 2 && group >= 2 && (
        <p className="radix-explain">{t.radixBinary(group, n % base)}</p>
      )}
      {base === 16 && n % base >= 10 && (
        <p className="radix-explain">{t.radixHex(n % base)}</p>
      )}
    </figure>
  );
}

export function BoardLab() {
  const [step, show] = useState(0);
  return (
    <figure className="board-lab">
      <figcaption>{t.boardTitle}</figcaption>
      <div className="board-shot">
        <img
          loading="lazy"
          width="1080"
          height="810"
          src="/orbit-board.webp"
          alt={t.boardTitle}
        />
        {[
          [24, 23],
          [83, 37],
          [47, 75],
        ].map(([x, y], i) => (
          <button
            type="button"
            key={i}
            style={{ left: x + "%", top: y + "%" }}
            aria-label={t.boardLabels[i]}
            aria-pressed={step === i}
            onClick={() => show(i)}
          >
            {i + 1}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        <b>
          {step + 1}. {t.boardLabels[step]}
        </b>
        <p>{t.boardNotes[step]}</p>
      </div>
      <a
        target="_blank"
        rel="noreferrer"
        href="https://commons.wikimedia.org/wiki/File:Atx_computer_motherboard_with_cpu_and_fan.jpg"
      >
        {t.boardCredit}
      </a>
    </figure>
  );
}
