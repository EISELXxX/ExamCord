import { ArrowLeft, ArrowRight, Check, ChevronRight, Layers, ListOrdered, Milestone, Timer } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { State, Topic } from './api'
import { ru as t } from './learning.ru'
import { SectionArt } from './SectionArt'
import './history.css'
import './informatics.css'

export function periodPath(section: string) {
  return section ? '/learn?period=' + encodeURIComponent(section) : '/learn'
}

export function sectionPath(section: string) {
  return section ? '/learn?section=' + encodeURIComponent(section) : '/learn'
}

export function SubjectSections({ state, selected = '', info = false }: {
  state: State; selected?: string; info?: boolean
}) {
  const title = info ? t.infoSections : t.periods
  const sections = [...new Set(state.topics.map(t => t.section))]
  return (
    <nav className={info ? "history-periods info-sections" : "history-periods"} aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
        <Link to="/learn" className="text-link">{info ? t.allSections : t.allPeriods}<ChevronRight size={16} /></Link>
      </div>
      <div className="history-index">
        {sections.map((section, i) => {
          const entries = state.topics.filter(topic => topic.section === section)
          const done = entries.filter(topic => state.read.includes(topic.id)).length
          const images = entries.flatMap(topic => topic.imageCredits || [])
          const cover = images.find(c => c.cover) ?? images.find(c => c.kind === 'photo') ?? images[0]
          const active = selected === section
          return (
            <Link
              to={active ? '/learn' : info ? sectionPath(section) : periodPath(section)}
              className="panel history-period"
              aria-current={active ? 'page' : undefined}
              key={section}
            >
              {info ? <SectionArt code={entries[0].code} /> : cover && <img src={cover.image} alt="" width="66" height="78" loading="lazy" />}
              <div>
                <small>{String(i + 1).padStart(2, '0')} · {t.thematicTopics(entries.length)}</small>
                <strong>{section}</strong>
                <span>{t.historyReadCount(done, entries.length)}</span>
              </div>
              {active && <Check className="section-check" size={15} aria-hidden />}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

export function SectionSiblings({ topic, state }: { topic: Topic; state: State }) {
  const info = topic.subject === 'informatics'
  const items = state.topics.filter(v => v.subject === topic.subject && v.section === topic.section)
  if (info && items.length < 2) return null
  return (
    <aside className="panel history-siblings">
      <h2>{info ? t.inSection : t.inPeriod}</h2>
      <nav aria-label={topic.section}>
        {items.map((item, i) => (
          <Link to={'/lesson/' + item.id} key={item.id} aria-current={item.id === topic.id ? 'page' : undefined}>
            <span>{state.read.includes(item.id)
              ? <Check size={16} aria-label={t.read} />
              : String(i + 1).padStart(2, '0')}</span>
            {item.title}
          </Link>
        ))}
      </nav>
      <Link to="/learn" className="text-link">{info ? t.allSections : t.allPeriods}<ChevronRight size={16} /></Link>
    </aside>
  )
}

export function TopicNeighbors({ topic, topics }: { topic: Topic; topics: Topic[] }) {
  topics = topics.filter(item => item.subject === topic.subject)
  const current = topics.findIndex(v => v.id === topic.id)
  if (current < 0) return null
  const prev = topics[current - 1]
  const next = topics[current + 1]
  if (!prev && !next) return null
  return (
    <nav className="history-neighbors" aria-label={t.lessonNav}>
      {prev && (
        <Link to={'/lesson/' + prev.id}>
          <small><ArrowLeft size={15}/>{t.prevTopic}</small>
          {prev.title}
        </Link>
      )}
      {next && (
        <Link to={'/lesson/' + next.id}>
          <small>{t.nextTopic}<ArrowRight size={15}/></small>
          {next.title}
        </Link>
      )}
    </nav>
  )
}

// Plain text only. A malformed block stays visible to the reader instead of losing a row.
export function HistoryBlock({ source, fallback }: { source: string; fallback: ReactNode }) {
  const [heading, ...lines] = source.trim().split(/\r?\n/).map(line => line.split('|').map(item => item.trim()))
  const [kind, title] = heading
  if (
    !['time', 'flow', 'cards'].includes(kind) || !lines.length ||
    [heading, ...lines].some(parts => parts.length !== 2 || !parts.every(Boolean))
  ) return <pre>{fallback}</pre>
  const Icon = kind === 'time' ? Timer : kind === 'flow' ? ListOrdered : Layers
  return (
    <figure className={'history-block history-' + kind}>
      <figcaption><Icon size={19} aria-hidden />{title}</figcaption>
      {kind === 'cards' ? (
        <dl>
          {lines.map(([key, value], i) => <div key={i}><dt>{key}</dt><dd>{value}</dd></div>)}
        </dl>
      ) : (
        <ol>
          {lines.map(([key, value], i) => (
            <li key={i}>
              <span aria-hidden="true">{kind === 'flow' ? i + 1 : <Milestone size={16} />}</span>
              <b>{key}</b><div>{value}</div>
            </li>
          ))}
        </ol>
      )}
    </figure>
  )
}
