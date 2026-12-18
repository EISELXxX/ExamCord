import { useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  BookOpen,
  BookMarked,
  ChevronDown,
  Clock3,
  ExternalLink,
  PencilLine,
} from "lucide-react";
import type { Topic } from "./api";
import { ru as t } from "./learning.ru";
import { Rich } from "./Rich";
import { diagramText } from "./StudyFigure";
import { lessonChapters } from "./logic";
import { InfoReader } from "./InfoReader";

type View = "lesson" | "exercises" | "books";

function Exercises({ rows }: { rows: NonNullable<Topic["exercises"]> }) {
  return (
    <>
      <p className="lesson-hint">{t.selfPractice}</p>
      {rows.map((row, i) => (
        <section className="lesson-problem" key={i}>
          <div className="lesson-name">
            <span>{i + 1}</span>
            <div>
              {row.chapter && row.chapter !== row.title && (
                <small className="lesson-topic">{row.chapter}</small>
              )}
              <h2>{row.title}</h2>
            </div>
          </div>
          <Rich text={row.prompt} />
          <details>
            <summary>
              <ChevronDown size={17} aria-hidden />
              <span>{t.solution}</span>
              <span>{t.hideSolution}</span>
            </summary>
            <Rich text={row.solution} solution />
          </details>
        </section>
      ))}
    </>
  );
}

function Books({ rows, external }: { rows: NonNullable<Topic["books"]>; external: boolean }) {
  return (
    <>
      <p className="lesson-hint">{t.pdfHelp}</p>
      {rows.map((book, i) => (
        <div key={i}>
          {book.chapter && rows[i - 1]?.chapter !== book.chapter && (
            <h2 className="lesson-chapter">{book.chapter}</h2>
          )}
          <a
            className="lesson-book"
            href={external ? book.href : book.href.replace(/^https:\/\/books\.okulyk\.com\/(\d+)\/\1\.pdf#page=(\d+)$/, "/books/$1?page=$2")}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="lr-mini">
              <BookMarked size={19} aria-hidden />
            </span>
            <span>
              {book.title}
              <small>{t.pdfPage(book.first, book.last)}</small>
            </span>
            <ExternalLink size={17} aria-hidden />
          </a>
        </div>
      ))}
    </>
  );
}

export function LessonMaterials({
  topic,
  bank,
  startPractice,
  children,
}: {
  topic: Topic;
  bank?: ReactNode;
  startPractice?: boolean;
  children: ReactNode;
}) {
  const { body, exercises = [], books = [] } = topic;
  const [view, setView] = useState<View>(bank && startPractice ? "exercises" : "lesson");
  const [chapter, setChapter] = useState("");
  const chapters = lessonChapters(topic);
  const parts = body?.split(/^## /m) ?? [];
  const aligned =
    chapters.length > 1 &&
    parts.length === chapters.length + 1 &&
    chapters.every((name, i) => parts[i + 1].split("\n")[0].trim() === name);
  const selected = aligned ? chapters.indexOf(chapter) : -1;
  const info = topic.subject === "informatics" && aligned;
  const text = selected < 0 ? body : "## " + parts[selected + 1];
  const illustrations = topic.imageCredits?.filter(credit => selected < 0 || text?.includes(credit.image)) ?? [];
  const tasks =
    selected < 0
      ? exercises
      : exercises.filter((row) => row.chapter === chapter);
  const sources =
    selected < 0 ? books : books.filter((row) => row.chapter === chapter);
  const picker = useRef<HTMLSelectElement>(null);
  const practice = useRef<HTMLButtonElement>(null);
  const practiceCount = tasks.length + (bank ? topic.quizCount + topic.testCount : 0);
  const materials = [
    { id: "lesson", label: t.lesson, icon: BookOpen, count: 0 },
    {
      id: "exercises",
      label: bank ? t.practice : t.exercises,
      icon: PencilLine,
      count: practiceCount,
    },
    {
      id: "books",
      label: t.textbooks,
      icon: BookMarked,
      count: sources.length,
    },
  ] as const;
  const minutes = Math.max(
    1,
    Math.ceil(
      diagramText(text || "")
        .trim()
        .split(/\s+/).length / 160,
    ),
  );
  return (
    <>
      {aligned && !(info && view === "lesson") && !(bank && view === "exercises") && (
        <label className="lesson-picker">
          <span>{t.subtopic}</span>
          <select
            ref={picker}
            value={chapter}
            onChange={(e) => {
              const name = e.target.value;
              setChapter(name);
              if (
                name &&
                ((view === "books" && !books.some((b) => b.chapter === name)) ||
                  (view === "exercises" &&
                    !exercises.some((e) => e.chapter === name)))
              )
                setView("lesson");
            }}
          >
            <option value="">{t.wholeLesson}</option>
            {chapters.map((name, index) => (
              <option key={name} value={name}>
                {index + 1}. {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {(books.length > 0 || exercises.length > 0 || bank) && (
        <nav aria-label={t.lessonNav} className="lesson-switch">
          {materials.map(({ id, label, icon: Icon, count }) =>
            id === "lesson" || count ? (
              <button
                key={id}
                type="button"
                ref={id === "exercises" ? practice : undefined}
                aria-pressed={view === id}
                onClick={() => setView(id)}
              >
                <Icon size={17} aria-hidden />
                {label}
                {count > 0 && <span>{count}</span>}
              </button>
            ) : null,
          )}
        </nav>
      )}
      {view === "lesson" && (
        <>
          {body && !info && (
            <small className="lesson-time">
              <Clock3 size={14} aria-hidden />
              {t.readingTime(minutes)}
            </small>
          )}
          {info ? (
            <InfoReader
              topic={topic}
              chapters={chapters}
              selected={selected}
              choose={setChapter}
              text={text || t.noLesson}
              minutes={minutes}
            />
          ) : <Rich
            start={selected < 0 ? 0 : selected}
            key={chapter}
            text={text || t.noLesson}
            credits={topic.imageCredits}
            chapters={selected < 0 ? chapters : undefined}
          />}
          {practiceCount > 0 && (
            <button
              type="button"
              className="lesson-next"
              onClick={() => {
                setView("exercises");
                practice.current?.focus({ preventScroll: true });
                practice.current?.scrollIntoView({ block: "start" });
              }}
            >
              {t.nextPractice}
              <ArrowRight size={17} />
            </button>
          )}
          {selected < 0 && children}
        </>
      )}
      {view === "exercises" && bank}
      {view === "exercises" && tasks.length > 0 && <Exercises key={chapter} rows={tasks} />}
      {view === "books" && <Books key={chapter} rows={sources} external={topic.subject !== "informatics"} />}
      {(view === "books" || view === "lesson") && illustrations.length > 0 && (
        <details className="study-sources">
          <summary>{t.sourceImages}</summary>
          {illustrations.map(credit => (
            <div key={credit.image}>
              <a href={credit.image} target="_blank" rel="noopener noreferrer">
                <img src={credit.image} loading="lazy" alt={t.enlargeImage} />
              </a>
              <div>
                {credit.source_url?.startsWith("https://") ? (
                  <a href={credit.source_url} target="_blank" rel="noopener noreferrer">{credit.author}</a>
                ) : credit.author}
                <br />
                {credit.license_url?.startsWith("https://") ? (
                  <a href={credit.license_url} target="_blank" rel="noopener noreferrer">{credit.license}</a>
                ) : credit.license}
                {credit.changes && <small>{credit.changes}</small>}
              </div>
            </div>
          ))}
        </details>
      )}
      {selected >= 0 && !(bank && view === "exercises") && (
        <button
          type="button"
          className="lesson-next"
          onClick={() => {
            setChapter(chapters[selected + 1] ?? "");
            setView("lesson");
            if (info) {
              const top = document.querySelector<HTMLElement>(".info-reading .lesson-switch button");
              top?.focus({ preventScroll: true });
              top?.scrollIntoView({ block: "start" });
              return;
            }
            picker.current?.focus({ preventScroll: true });
            picker.current?.scrollIntoView({ block: "center" });
          }}
        >
          {chapters[selected + 1]
            ? t.nextChapter + chapters[selected + 1]
            : t.wholeLesson}
          <ArrowRight size={17} />
        </button>
      )}
    </>
  );
}
