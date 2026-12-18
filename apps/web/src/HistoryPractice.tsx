import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  FileText,
  Layers,
  ListChecks,
  ListOrdered,
  Pause,
  Play as Start,
  ScanText,
  Timer,
  Waypoints,
  Zap,
} from "lucide-react";
import type { Question, State, Topic } from "./api";
import { ru as t } from "./learning.ru";
import { formSizes, lastResult, practiceUrl } from "./variants";
import landscape from "./history-steppe.svg";
import "./history-practice.css";

export const historyCode = "kazakhstan-history";
export const formats = [
  { name: "Вспомни термин", icon: Zap, seconds: 20 },
  { name: "Хронология", icon: ListOrdered, seconds: 40 },
  { name: "Выбери верные", icon: ListChecks, seconds: 45 },
  { name: "Найди пары", icon: Waypoints, seconds: 45 },
  { name: "Связи и выводы", icon: ScanText, seconds: 35 },
  { name: "Работа с текстом", icon: FileText, seconds: 60 },
];
const datesRange = (n: number) => n * 10 - 9 + "–" + n * 10;
export const dateTitle = (n: number) => "100 дат · " + datesRange(n);
export const datesHint =
  "Вспомни, когда произошло каждое событие. В раунде 10 вопросов с разбором после ответа.";
export const paceHint = (seconds: number) =>
  "Ориентир на вопрос — " +
  seconds +
  " сек. Таймер можно поставить на паузу. За время баллы не снимаются.";
const dateLink = (n: number) => "/play/quiz?form=" + n;

export function HistoryDates({ state }: { state: State }) {
  const rounds = state.historyDateForms;
  if (state.user?.course?.subject !== historyCode || !rounds?.length)
    return null;
  const last = (n: number) =>
    state.history.find((r) => r.purpose === "dates" && r.form === n);
  const active = state.active?.purpose === "dates" && state.active.form;
  const next = active || rounds.find((n) => !last(n));
  const done = rounds.filter(last).length;
  return (
    <section className="panel kz-dates" aria-labelledby="kz-dates-title">
      <div className="kz-horizon">
        <img src={landscape} alt="" aria-hidden />
        <div>
          <span className="eyebrow">Тренажёр хронологии</span>
          <h2 id="kz-dates-title">100 дат истории Казахстана</h2>
          <p>
            Выбери раунд из 10 событий. После каждого ответа откроется разбор.
          </p>
        </div>
      </div>
      <div className="kz-rounds">
        <div className="kz-rounds-head">
          <strong>
            Пройдено раундов · {done} из {rounds.length}
          </strong>
          {next && (
            <Link className="text-link" to={dateLink(next)}>
              {active || done ? "Продолжить" : "Начать"}{" "}
              <ArrowRight size={16} />
            </Link>
          )}
        </div>
        <nav aria-label="Раунды по датам">
          {rounds.map((n) => {
            const score = last(n);
            return (
              <Link
                key={n}
                to={dateLink(n)}
                data-next={n === next}
                data-done={!!score}
                aria-label={
                  "Даты " +
                  datesRange(n) +
                  (score
                    ? " · " + t.lastScore(score.score, score.maxScore)
                    : "")
                }
              >
                <b>{datesRange(n)}</b>
                <small>
                  {active === n ? (
                    "В работе"
                  ) : score ? (
                    <>
                      <Check size={12} />
                      {score.score}/{score.maxScore}
                    </>
                  ) : (
                    "Раунд " + n
                  )}
                </small>
              </Link>
            );
          })}
        </nav>
      </div>
    </section>
  );
}

export function HistoryPractice({
  state,
  topic,
}: {
  state: State;
  topic: Topic;
}) {
  const quizzes = formSizes(topic, "quiz"),
    tests = formSizes(topic, "test");
  const seen = new Set(state.reviewed);
  const reviewed = topic.cards.filter((c) => seen.has(c.id)).length;
  return (
    <div className="kz-bank">
      {!!topic.cards.length && (
        <Link className="kz-deck" to={"/cards/" + topic.id}>
          <span className="kz-icon">
            <Layers size={22} />
          </span>
          <span>
            <strong>Карточки по теме</strong>
            <small>
              {t.cardCount(topic.cards.length)} ·{" "}
              {reviewed ? "В повторении " + reviewed : t.browse}
            </small>
          </span>
          <ChevronRight size={18} />
        </Link>
      )}
      {(["quiz", "test"] as const).map((mode) => {
        const quiz = mode === "quiz";
        const sizes = quiz ? quizzes : tests;
        if (!sizes.length) return null;
        const scores = sizes.map((_, i) =>
          lastResult(state.history, topic.id, mode, i + 1),
        );
        return (
          <section key={mode} className={"kz-set is-" + mode}>
            <div className="lr-line">
              <h2>{quiz ? "Квизы" : "Тесты"}</h2>
              <small>
                Пройдено {scores.filter(Boolean).length} из {sizes.length}
              </small>
            </div>
            <p>
              {quiz
                ? "После каждого ответа — разбор. Таймер показывает время на один вопрос."
                : "В каждом варианте 10 отдельных вопросов и две подборки по 5 заданий с общим текстом или таблицей."}
            </p>
            <div className="kz-tiles">
              {sizes.map((count, i) => {
                const score = scores[i];
                const format = quiz ? formats[i] : null;
                const Icon = format?.icon ?? FileText;
                const active =
                  state.active?.topicId === topic.id &&
                  state.active.mode === mode &&
                  state.active.form === i + 1;
                return (
                  <Link
                    key={i}
                    to={practiceUrl(topic.id, mode, i + 1)}
                    data-done={!!score}
                  >
                    <span className="kz-icon">
                      <Icon size={19} aria-hidden />
                    </span>
                    <span>
                      <strong>
                        {format?.name ??
                          (quiz ? "Квиз " : "Вариант ") + (i + 1)}
                      </strong>
                      <small>
                        {t.questionCount(count)}
                        {format && (
                          <>
                            {" "}
                            · <Clock3 size={12} /> {format.seconds} сек
                          </>
                        )}
                      </small>
                    </span>
                    {active ? (
                      <Start size={16} aria-label={t.resume} />
                    ) : score ? (
                      <b title={t.lastScore(score.score, score.maxScore)}>
                        {score.score}/{score.maxScore}
                      </b>
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function HistoryCard({ text, back }: { text: string; back: boolean }) {
  const [lead, ...rest] = text.split("\n");
  if (!back)
    return (
      <div className="kz-card">
        {rest.length > 0 && <small>{lead}</small>}
        <strong>
          <GapText text={rest.length ? rest.join(" ") : lead} />
        </strong>
      </div>
    );
  const sep = text.includes(" · ") ? " · " : text.includes(" — ") ? " — " : "";
  const parts = sep && text.indexOf(sep) < 52 ? text.split(sep) : [text];
  return (
    <div className="kz-card">
      <strong>{parts[0]}</strong>
      {parts.length > 1 && <span>{parts.slice(1).join(sep)}</span>}
    </div>
  );
}

export function QuizPace({ seconds }: { seconds: number }) {
  const [paused, setPaused] = useState(false);
  const [remaining, setRemaining] = useState(seconds);
  const running = remaining > 0 && !paused;
  useEffect(() => {
    if (!running) return;
    const until = Date.now() + remaining * 1000;
    const id = window.setInterval(
      () => setRemaining(Math.max(0, Math.ceil((until - Date.now()) / 1000))),
      250,
    );
    return () => window.clearInterval(id);
  }, [running]);
  return (
    <div className="kz-pace">
      <Timer size={16} />
      {remaining > 0 ? (
        <>
          <span role="timer">{remaining} сек</span>
          <progress
            value={remaining}
            max={seconds}
            aria-label="Оставшееся время"
          />
          <button
            type="button"
            onClick={() => setPaused(!paused)}
            aria-label={paused ? "Продолжить отсчёт" : "Приостановить отсчёт"}
          >
            {paused ? <Start size={15} /> : <Pause size={15} />}
          </button>
        </>
      ) : (
        <span>Время вышло. Можно ответить без штрафа.</span>
      )}
    </div>
  );
}

function GapText({ text }: { text: string }) {
  return (
    <>
      {text.split("▢").map((part, i) => (
        <Fragment key={i}>
          {!!i && <span className="kz-gap" role="img" aria-label="Пропуск" />}
          {part}
        </Fragment>
      ))}
    </>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <div className="kz-lines">
      {lines.map((line, i) => {
        const match = line.match(/^(\d+|[А-ЯA-Z])[.)]\s+(.+)$/u);
        return (
          <div key={i}>
            {match && <b>{match[1]}</b>}
            <span>
              <GapText text={match?.[2] ?? line} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Passage({ text }: { text: string }) {
  const [heading, ...lines] = text.split("\n");
  const isTable = lines[0] === "Заголовок  /  Пояснение";
  const rows = lines
    .slice(1)
    .map((line) => line.replace(/^\d+\.\s+/, "").split("  /  "));
  return (
    <div className="kz-passage">
      <span className="eyebrow">
        {isTable ? "Таблица" : "Отрывки из конспекта"}
      </span>
      <strong>{heading.replace(/^Учебная (таблица|подборка)\.\s+/, "")}</strong>
      {isTable && rows.every((r) => r.length === 2) ? (
        <table>
          <thead>
            <tr>
              <th>№</th>
              <th>Заголовок</th>
              <th>Пояснение</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([title, detail], i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                <td>
                  <GapText text={title} />
                </td>
                <td>
                  <GapText text={detail} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Lines lines={lines} />
      )}
    </div>
  );
}

export function HistoryQuestion({ question }: { question: Question }) {
  const [prompt, ...lines] = question.text.split("\n");
  return (
    <div className="kz-question">
      {question.context && <Passage text={question.context} />}
      <div className="kz-prompt">
        <GapText text={prompt} />
      </div>
      {lines.length > 0 && <Lines lines={lines} />}
    </div>
  );
}

export function MatchChoices({
  q,
  answer,
  choose,
  disabled,
  correct,
}: {
  q: Question;
  answer: string[];
  choose: (a: string[]) => void;
  disabled: boolean;
  correct?: string[];
}) {
  return (
    <div className="kz-match">
      <Lines
        lines={q.options.map(
          (option, i) => String.fromCharCode(65 + i) + ". " + option.text,
        )}
      />
      {q.pairs?.map((name, i) => (
        <fieldset key={i} disabled={disabled}>
          <legend>{name}</legend>
          <div>
            {q.options.map((option, j) => {
              const selected = answer[i] === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={selected}
                  aria-label={String.fromCharCode(65 + j) + ". " + option.text}
                  data-mark={
                    correct &&
                    (correct[i] === option.id
                      ? "right"
                      : selected
                        ? "wrong"
                        : "")
                  }
                  onClick={() => {
                    const values = q.pairs!.map((_, k) =>
                      k !== i ? answer[k] || "" : selected ? "" : option.id,
                    );
                    choose(values.some(Boolean) ? values : []);
                  }}
                >
                  {String.fromCharCode(65 + j)}
                  {correct?.[i] === option.id && <Check size={14} />}
                </button>
              );
            })}
          </div>
          {answer[i] && (
            <small>{q.options.find((o) => o.id === answer[i])?.text}</small>
          )}
        </fieldset>
      ))}
    </div>
  );
}
