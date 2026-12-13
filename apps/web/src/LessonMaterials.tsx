import { useRef, useState, type ReactNode } from 'react'
import { ArrowRight, BookOpen, BookMarked, ChevronDown, Clock3, ExternalLink, PencilLine } from 'lucide-react'
import type { Topic } from './api'
import { ru as t } from './learning.ru'
import { Rich } from './Rich'
import { diagramText } from './StudyFigure'
import { lessonChapters } from './logic'

type View = 'lesson' | 'exercises' | 'books'

function Exercises({ rows }: { rows: NonNullable<Topic['exercises']> }) {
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
            <Rich text={row.solution} />
          </details>
        </section>
      ))}
    </>
  )
}

function Books({ rows }: { rows: NonNullable<Topic['books']> }) {
  return (
    <>
      <p className="lesson-hint">{t.pdfHelp}</p>
      {rows.map((book, i) => (
        <div key={i}>
          {book.chapter && rows[i - 1]?.chapter !== book.chapter && (
            <h2 className="lesson-chapter">{book.chapter}</h2>
          )}
          <a className="lesson-book" href={book.href} target="_blank" rel="noopener noreferrer">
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
  )
}

export function LessonMaterials({ topic, children }: { topic: Topic; children: ReactNode }) {
  const { body, exercises = [], books = [] } = topic
  const [view, setView] = useState<View>('lesson')
  const practice = useRef<HTMLButtonElement>(null)
  const materials = [
    { id: 'lesson', label: t.lesson, icon: BookOpen, count: 0 },
    { id: 'exercises', label: t.exercises, icon: PencilLine, count: exercises.length },
    { id: 'books', label: t.textbooks, icon: BookMarked, count: books.length },
  ] as const
  const minutes = Math.max(1, Math.ceil(diagramText(body).trim().split(/\s+/).length / 160))
  return (
    <>
      {(books.length > 0 || exercises.length > 0) && (
        <nav aria-label={t.lessonNav} className="lesson-switch">
          {materials.map(({ id, label, icon: Icon, count }) =>
            id === 'lesson' || count ? (
              <button
                key={id}
                type="button"
                ref={id === 'exercises' ? practice : undefined}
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
      {view === 'lesson' && (
        <>
          {body && (
            <small className="lesson-time">
              <Clock3 size={14} aria-hidden />
              {t.readingTime(minutes)}
            </small>
          )}
          <Rich text={body || t.noLesson} chapters={lessonChapters(topic)} />
          {exercises.length > 0 && (
            <button
              type="button"
              className="lesson-next"
              onClick={() => {
                setView('exercises')
                practice.current?.focus({ preventScroll: true })
                practice.current?.scrollIntoView({ block: 'start' })
              }}
            >
              {t.nextPractice}
              <ArrowRight size={17} />
            </button>
          )}
          {children}
        </>
      )}
      {view === 'exercises' && <Exercises rows={exercises} />}
      {view === 'books' && <Books rows={books} />}
    </>
  )
}
