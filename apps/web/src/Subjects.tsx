import {
  BookOpen,
  Binary,
  Calculator,
  ChevronRight,
  CodeXml,
  FlaskConical,
  Globe2,
  Landmark,
  Leaf,
  Scale,
  SquareRadical,
  Target,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { maxScore, selectedSpace, type State, type SubjectChoice } from './api'
import { t } from './ru'
import { remaining, type Goal } from './logic'
import './subjects.css'

const symbols: Record<string, typeof BookOpen> = {
  informatics: CodeXml,
  mathematics: SquareRadical,
  chemistry: FlaskConical,
  biology: Leaf,
  geography: Globe2,
  law: Scale,
  'world-history': Landmark,
  'kazakhstan-history': Landmark,
  'math-literacy': Calculator,
  'reading-literacy': BookOpen,
}

export function SubjectIcon({ code }: { code: string }) {
  const Icon = symbols[code] ?? Binary
  return (
    <span className="space-icon" data-code={code}>
      <Icon size={21} aria-hidden />
    </span>
  )
}

export function spaceStatus(s: SubjectChoice) {
  if (s.status === 'closed') return t.closed
  if (s.status === 'soon' || !s.total) return t.soon
  return t.readCount(s.done ?? 0, s.total)
}

export function SpaceHome({
  state,
  goal,
  directions,
  editGoal,
  label,
}: {
  state: State
  goal: Goal | null
  directions: () => void
  editGoal: () => void
  label: string
}) {
  const space = selectedSpace(state)!
  const total = state.topics.length
  const next = remaining(state)
  const max = maxScore(state)
  const ready = total > 0
  const current = state.read.length
  const last = state.history[0]

  return (
    <>
      <section className="hero space-hero" data-code={space.code}>
        <div className="hero-copy">
          <button className="space-label" onClick={directions}>
            {t.spaceGroups[space.group]} <ChevronRight size={15} />
          </button>
          <h1>{space.title}</h1>
          <p>
            {ready
              ? next
                ? t.nextLesson(next.title)
                : t.suggestComplete
              : space.status === 'closed'
                ? t.closed
                : t.comingCourse}
          </p>
          {ready ? (
            <Link className="btn primary" to={next ? '/lesson/' + next.id : '/learn'}>
              {next ? (current ? t.continue : t.startStudy) : t.lessons}
              <ChevronRight size={17} />
            </Link>
          ) : (
            <button className="btn primary" onClick={directions}>
              {t.switchSubject}
              <ChevronRight size={17} />
            </button>
          )}
        </div>
        <div className="trajectory" aria-hidden="true">
          <i />
          <i />
        </div>
        <img className="astro" src="/orbit.webp" fetchPriority="high" alt="" />
      </section>
      <section className="space-summary panel">
        <Link to="/stats">
          <SubjectIcon code={space.code} />
          <span>
            <small>{t.level}</small>
            <strong>{state.level || t.levelEmpty}</strong>
          </span>
          <ChevronRight size={16} />
        </Link>
        <div>
          <small>{t.completed}</small>
          <strong>{ready ? current + ' / ' + total : spaceStatus(space)}</strong>
          {ready && <progress value={current} max={total} aria-label={t.completed} />}
        </div>
        <div>
          <small>{t.latestResult}</small>
          <strong>
            {last ? (
              <Link to={'/results/' + last.id}>
                {last.score} / {last.maxScore} ↗
              </Link>
            ) : (
              t.noAttemptsYet
            )}
          </strong>
        </div>
        <button onClick={editGoal}>
          <span>
            <small>{goal ? label : t.spaceGoal}</small>
            <strong>{goal ? goal.score + ' / ' + max : t.setGoal}</strong>
          </span>
          <Target size={19} />
        </button>
      </section>
    </>
  )
}
