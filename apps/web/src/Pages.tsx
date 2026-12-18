import {Coach} from './Growth'
import { SubjectSections } from './HistoryNotes'
import { ReferenceLauncher } from './InfoReference'
import { HistoryDates } from './HistoryPractice'
import {PlanLink} from './EntPlanner'
import { SpaceHome, SubjectIcon, spaceStatus } from './Subjects'
import { stale, selectedSpace, type SubjectChoice } from './api'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  BookOpen,
  Bookmark,
  CalendarDays,
  ChartNoAxesColumn,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  CodeXml,
  FileQuestion,
  FlaskConical,
  Leaf,
  Scale,
  Globe2,
  Flame,
  History,
  Images,
  Layers,
  ListChecks,
  LockKeyhole,
  PencilLine,
  Plus,
  Search,
  SquareRadical,
  Target,
  Trophy,
  X,
} from 'lucide-react'
import { type PageProps, type State, type Track, post, selectedTitle } from './api'
import { t, count } from './ru'
import { ru as lesson } from './learning.ru'
import { Choices, OrbitArt } from './motion'
import {
  activity,
  appKey,
  dateKey,
  fmt,
  lessonExcerpt,
  historyNotesOnly,
  lessonChapters,
  matchTopic,
  moveDay,
  readLocal,
  remaining,
  streak,
  targetDays,
  week,
  type Goal,
} from './logic'

export type ScreenProps = PageProps & { goal: Goal | null; editGoal: () => void; directions: () => void }

export function Empty({
  icon,
  title,
  subtitle,
  children,
}: {
  icon: ReactNode
  title: string
  subtitle: string
  children?: ReactNode
}) {
  return (
    <div className="panel empty-state">
      <span className="empty-icon">{icon}</span>
      <h2>{title}</h2>
      <p>{subtitle}</p>
      {children}
    </div>
  )
}

function WeekPanel({ state }: { state: State }) {
  const [offset, change] = useState(0)
  const [backward, setBackward] = useState(false)
  function step(delta: number) {
    setBackward(delta < 0)
    change((current) => Math.min(0, current + delta))
  }
  const today = new Date(),
    days = week(moveDay(today, 7 * offset))
  const active = activity(
    state,
    state.user?.course ? readLocal<string[]>(appKey(state) + 'activity', []) : [],
  )
  const n = days.filter((day) => active.includes(dateKey(day))).length
  return (
    <section className="panel week">
      <div className="section-head">
        <h2>{t.week}</h2>
        <Link className="icon-btn bare" to="/stats" aria-label={t.toStats}>
          <ArrowRight size={19} />
        </Link>
      </div>
      <div className="week-nav">
        <button className="icon-btn bare" aria-label={t.lastWeek} onClick={() => step(-1)}>
          <ChevronLeft />
        </button>
        <strong key={offset} data-back={backward}>
          {days[0].getMonth() === days[6].getMonth()
            ? days[0].getDate()
            : fmt(days[0], { month: 'short', day: 'numeric' })}{' '}
          – {fmt(days[6])}
        </strong>
        <button
          className="icon-btn bare"
          aria-label={t.nextWeek}
          onClick={() => step(1)}
          disabled={offset === 0}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="week-grid" key={offset} data-back={backward}>
        {days.map((day, i) => {
          const stamp = dateKey(day),
            isToday = stamp === dateKey(today),
            done = active.includes(stamp)
          return (
            <div
              key={stamp}
              className={(isToday ? 'today ' : '') + (done ? 'done' : '')}
              title={fmt(day) + ' · ' + (done ? t.active : t.inactive)}
            >
              <span>{t.weekDays[i]}</span>
              <b>{done ? <Check size={17} /> : day.getDate()}</b>
            </div>
          )
        })}
      </div>
      <div className="week-total">
        <span>{offset ? t.weekPast : t.weekGoal}</span>
        <strong>
          {n} {t.from7}
        </strong>
      </div>
      <div className="bar">
        <i style={{ width: (100 * n) / 7 + '%' }} />
      </div>
      <div className="streak">
        <span className="warm">
          <Flame size={20} />
        </span>
        {t.streak}
        <strong>{streak(active)}</strong>
      </div>
    </section>
  )
}

function Resume({ state }: { state: State }) {
  const a = state.active
  return a ? (
    <Link
      className="panel resume"
      to={
        '/play/' +
        a.mode +
        (a.topicId ? '/' + a.topicId : '') +
        (a.form && a.form > 1 ? '?form=' + a.form : '')
      }
    >
      <Clock3 size={20} />
      <div>
        <b>{a.title}</b>
        <small>{t.activeTest}</small>
      </div>
      <span>
        {t.continue} <ArrowRight size={16} />
      </span>
    </Link>
  ) : null
}

function UpcomingSubjects({ track, course = false }: { track: Track; course?: boolean }) {
  const current = t.tracks[track]
  const icons = {
    infomat: [CodeXml, SquareRadical],
    law_history: [Scale, Globe2],
    chem_bio: [FlaskConical, Leaf],
    geo_bio: [Globe2, Leaf],
  }[track]
  return (
    <>
      {[current.subject, current.second].map((title, i) => {
        if (course && i === 0) return null
        const Icon = icons[i]
        return (
          <div className="subject" key={title}>
            <span className={i ? 'tile blue' : 'tile'}>
              <Icon />
            </span>
            <strong>{title}</strong>
            <span className="soon">
              <LockKeyhole />
              {track === 'infomat' && i === 0 ? t.closed : t.soon}
            </span>
          </div>
        )
      })}
    </>
  )
}

export function TrackPending({
  track,
  path,
  login,
  space,
  directions,
}: {
  track?: Track | null
  path: string
  space?: SubjectChoice
  directions?: () => void
  login: () => void
}) {
  if (track === null) return <Empty icon={<LockKeyhole />} title={t.waiting} subtitle={t.inviteHint} />
  if (!track)
    return (
      <Empty icon={<LockKeyhole />} title={t.subjects} subtitle={t.signInTrack}>
        <button className="btn primary" onClick={login}>
          {t.signIn}
        </button>
      </Empty>
    )
  if (space)
    return (
      <Empty
        icon={<SubjectIcon code={space.code} />}
        title={space.title}
        subtitle={space.status === 'closed' ? t.closedHint : t.comingCourse}
      >
        <button className="btn primary" onClick={directions}>
          {t.switchSubject}
        </button>
        <Link className="text-link" to="/">
          {t.toHome}
        </Link>
      </Empty>
    )
  const exam = path === '/exam' || path.startsWith('/play/exam')
  const stats = path === '/stats' || path.startsWith('/results')
  const hint =
    track === 'infomat' ? t.closedHint : exam ? t.preparingExam : stats ? t.preparingStats : t.preparingHint
  return (
    <div className="page-flow">
      <div className="panel exam-main">
        <div className="exam-head">
          <div>
            <span className="eyebrow">{t.myDir}</span>
            <h2>{t.tracks[track].full}</h2>
          </div>
          <OrbitArt src={exam ? '/clock.webp' : path.startsWith('/cards') ? '/deck.webp' : '/book.webp'} />
        </div>
        <section className="inset">
          <UpcomingSubjects track={track} />
          <p className="subtle">{hint}</p>
        </section>
      </div>
      <Link className="text-link" to="/">
        <ChevronLeft size={16} />
        {t.toHome}
      </Link>
    </div>
  )
}

export function Home(p: ScreenProps) {
  const { state, goal } = p
  const track = state.user?.track
  const current = track && t.tracks[track]
  const selected = selectedTitle(state)
  const days = goal ? targetDays(goal.date) : 0
  const label = days
    ? t.daysUntil(count(days, t.day))
    : goal?.date === dateKey(new Date())
      ? t.todayGoal
      : t.passed
  const quick = [
    ['book', t.lessons, t.lessonsSub, '/learn'],
    ['deck', t.reviews, t.cardsSub, '/cards'],
    ['clock', t.exam, t.examSub, '/exam'],
  ]
  const amount = state.topics.length
  const space = selectedSpace(state)
  const [switching, setSwitching] = useState(false)
  async function switchTo(code: string) {
    if (switching || code === space?.code) return
    setSwitching(true)
    try {
      p.update(await post<State>('subject/', { subject: code, ownerId: state.user?.id }))
    } catch (e) {
      if (!stale(e)) p.toast(t.subjectUnavailable)
    } finally {
      setSwitching(false)
    }
  }
  return (
    <div className="home page-flow">
      {space ? (
        <SpaceHome {...p} label={goal?.date?label:t.spaceGoal} />
      ) : (
        <section className="hero">
          <div className="hero-copy" key={goal ? goal.date + '-' + goal.score : 'empty'}>
            <h1>{goal ? t.scoreTitle(goal.score) : t.goalHero}</h1>
            <p>{goal ? (current ? t.goalFormat(label, selected || current.subject) : label) : t.heroText}</p>
            <button className="btn primary" onClick={p.editGoal}>
              {goal ? t.goalEdit : t.setGoal}
              {goal ? <PencilLine size={17} /> : <ArrowRight size={18} />}
            </button>
          </div>
          <div className="trajectory" aria-hidden="true">
            <i />
            <i />
          </div>
          <div className="constellation" aria-hidden="true">
            <i className="art-spark" />
            <i className="art-spark" />
            <i className="art-spark" />
          </div>
          <img className="astro" src="/orbit.webp" fetchPriority="high" alt="" />
        </section>
      )}
      <PlanLink state={state}/>

      <Resume state={state} />
      {state.user?.course?.subject === 'kazakhstan-history' && state.topics.length > 0 ? <SubjectSections state={state} /> : (!space || amount > 0) && (
        <section>
          <h2 className="group-heading">{t.quick}</h2>
          <div className="shortcuts">
            {quick.map(([icon, title, sub, path]) => (
              <Link to={path} key={path} className="panel quick">
                <img src={'/' + icon + '.webp'} alt="" />
                <div>
                  <strong>{title}</strong>
                  <small>{sub}</small>
                </div>
                <ChevronRight size={18} />
              </Link>
            ))}
          </div>
        </section>
      )}
      <div className="home-grid">
        {space ? (
          <section className="panel subjects">
            <div className="section-head">
              <h2>{t.subjects}</h2>
              <button className="text-link" onClick={p.directions}>
                {t.subjectsLink}
                <ChevronRight size={15} />
              </button>
            </div>
            {state.user?.subjects
              ?.filter((s) => s.group === space.group)
              .map((s) => (
                <button
                  className="subject first founder-link"
                  key={s.code}
                  disabled={switching}
                  aria-pressed={space.code === s.code}
                  onClick={() => void switchTo(s.code)}
                >
                  <SubjectIcon code={s.code} />
                  <div>
                    <strong>{s.title}</strong>
                    <small>{spaceStatus(s)}</small>
                  </div>
                  {space.code === s.code ? <Check /> : <ChevronRight />}
                </button>
              ))}
          </section>
        ) : (
          <section className="panel subjects">
            <div className="section-head">
              <h2>{t.subjects}</h2>
              {current && !state.user?.founderSubjects && (
                <button className="text-link" onClick={p.directions}>
                  {current.short}
                  <ChevronRight size={15} />
                </button>
              )}
            </div>
            {state.user?.course && (
              <Link className="subject first" to="/learn">
                <span className="tile">{selected ? <BookOpen /> : <CodeXml />}</span>
                <div>
                  <strong>{selected || t.subject}</strong>
                  <small>
                    {amount
                      ? count(amount, t.topics) + ' · ' + Math.round((state.read.length * 100) / amount) + '%'
                      : t.noTopics}
                  </small>
                </div>
                <ChevronRight />
              </Link>
            )}
            {state.user?.founderSubjects ? (
              <button type="button" className="subject first founder-link" onClick={p.directions}>
                <span className="tile blue">
                  <Layers />
                </span>
                <div>
                  <strong>{t.subjectsLink}</strong>
                  <small>{t.founder}</small>
                </div>
                <ChevronRight />
              </button>
            ) : track ? (
              <UpcomingSubjects track={track} course={!!state.user?.course} />
            ) : state.user ? (
              <div className="guest-track">
                <LockKeyhole />
                <p className="subtle">{t.inviteHint}</p>
              </div>
            ) : (
              <div className="guest-track">
                <span className="tile">
                  <BookOpen />
                </span>
                <p className="subtle">{t.signInTrack}</p>
                <button className="btn" onClick={p.login}>
                  {t.signIn}
                </button>
              </div>
            )}
          </section>
        )}
        <WeekPanel state={state} />
      </div>
    </div>
  )
}

export function Catalog(p: ScreenProps & { savedOnly?: boolean }) {
  const { state, savedOnly } = p
  const [query, search] = useState(''),
    [filter, setFilter] = useState(0)
  const [params, setParams] = useSearchParams()
  const history = state.user?.course?.subject === 'kazakhstan-history'
  const info = state.user?.course?.subject === 'informatics'
  const grouped = (history || info) && !savedOnly
  const section = params.get(history ? 'period' : 'section')
  const selected = grouped && section && state.topics.some(t => t.section === section) ? section : ''
  const topics = state.topics.filter((item) => !savedOnly || state.saved.includes(item.id))
  const visible = topics.filter(
    (item) => (!selected || item.section === selected) && matchTopic(item, query)
      && (!filter || state.read.includes(item.id) === (filter === 1)),
  )
  const groups = Array.from(new Set(visible.map((v) => v.section)))
  async function save(topicId: number) {
    if (!state.user) return p.login()
    try {
      p.update(await post<State>('bookmark/', { topicId, saved: !state.saved.includes(topicId) }))
    } catch (e) {
      if (!stale(e)) p.toast(t.err)
    }
  }
  return (
    <div className={grouped ? 'page-flow history-catalog' : 'page-flow'}>
      {!savedOnly && (
        <div className="panel course-heading">
          <span className="tile">{selectedTitle(state) ? <BookOpen /> : <CodeXml />}</span>
          <div>
            <h2>{selectedTitle(state) || t.subject}</h2>
            <small>
              {selectedSpace(state)
                ? t.spaceGroups[selectedSpace(state)!.group]
                : state.user?.founderSubjects
                  ? t.founder
                  : t.info}{' '}
              · {count(topics.length, t.topics)}
            </small>
          </div>
          <button className="btn" onClick={p.directions}>
            {state.user?.subjects ? t.subjectsLink : t.direction}
            <ChevronRight size={16} />
          </button>
        </div>
      )}
      {!savedOnly && <Resume state={state} />}
      {info && !savedOnly && <ReferenceLauncher topics={state.topics} />}
      {history && !savedOnly && !selected && !query && <HistoryDates state={state} />}
      {grouped && topics.length > 0 && <SubjectSections state={state} info={info} selected={selected} />}
      {topics.length === 0 ? (
        <Empty
          icon={savedOnly ? <Bookmark /> : <BookOpen />}
          title={savedOnly ? t.savedEmpty : t.emptyCourse}
          subtitle={savedOnly ? t.savedDesc : t.emptyCourseDesc}
        >
          {savedOnly ? (
            <Link className="btn primary" to="/learn">
              {t.toLearn}
              <ArrowRight size={16} />
            </Link>
          ) : state.user?.staff ? (
            <a className="btn primary" href="/admin/">
              <Plus size={16} />
              {t.newTopic}
            </a>
          ) : null}
        </Empty>
      ) : (
        <>
          <div className="series-head">
            <h2>{history ? lesson.historyNotes : info ? lesson.infoNotes : t.syllabus}</h2>
            <div className="searchbox">
              <Search size={18} />
              <input
                value={query}
                aria-label={history ? lesson.topicSearch : info ? lesson.infoSearch : t.search}
                placeholder={history ? lesson.topicSearch : info ? lesson.infoSearch : t.search}
                onChange={(e) => search(e.target.value)}
              />
              {query && (
                <button aria-label={t.clearSearch} onClick={() => search('')}>
                  <X size={16} />
                </button>
              )}
            </div>
          </div>
          <Choices active={filter}>
            {[t.topicsAll, t.read, t.unread].map((v, i) => (
              <button key={v} aria-pressed={i === filter} onClick={() => setFilter(i)}>
                {v}
              </button>
            ))}
          </Choices>
          {groups.map((section) => (
            <section key={section} className="panel course-list">
              <h3>{section || selectedTitle(state) || t.subject}</h3>
              {visible
                .filter((topic) => topic.section === section)
                .map((topic) => {
                  const excerpt = lessonExcerpt(topic, query)
                  return (
                  <div key={topic.id} className="item">
                    <Link to={'/lesson/' + topic.id}>
                      {state.read.includes(topic.id) ? <CircleCheck className="positive" /> : <BookOpen />}
                      <div>
                        <strong>{topic.title}</strong>
                        {excerpt ? (
                          <small className="history-excerpt" aria-label={lesson.topicMatch}>
                            {excerpt.before}<mark>{excerpt.match}</mark>{excerpt.after}
                          </small>
                        ) : topic.description && <small>{topic.description}</small>}
                        <span className="course-materials">
                          {lessonChapters(topic).length > 0 && (
                            <span>
                              <BookOpen aria-hidden />
                              {lesson.chapters(lessonChapters(topic).length)}
                            </span>
                          )}
                          {!!topic.imageCredits?.length && (
                            <span><Images aria-hidden />{lesson.illustrations(topic.imageCredits.length)}</span>
                          )}
                          {topic.cards.length > 0 && (
                            <span>
                              <Layers aria-hidden />
                              {lesson.cardCount(topic.cards.length)}
                            </span>
                          )}
                          {history && !!topic.forms?.quiz.length && (
                            <span><Clock3 aria-hidden />{t.historyQuizCount(topic.forms.quiz.length)}</span>
                          )}
                          {topic.testCount > 0 && (
                            <span>
                              <ListChecks aria-hidden />
                              {history && topic.forms ? t.historyTestCount(topic.forms.test.length) :
                                topic.forms?'Тесты · '+topic.forms.test.length+' · заданий '+topic.testCount:lesson.testSize(Math.min(10, topic.testCount))}
                            </span>
                          )}
                        </span>
                      </div>
                    </Link>
                    <button
                      className="icon-btn bare"
                      onClick={() => save(topic.id)}
                      aria-label={state.saved.includes(topic.id) ? t.unSaveTopic : t.saveTopic}
                    >
                      <Bookmark fill={state.saved.includes(topic.id) ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                  )
                })}
            </section>
          ))}
          {!groups.length && (
            <Empty icon={<Search />} title={t.nothingFound} subtitle={query ? t.otherQuery : t.noFiltered}>
              <button
                className="btn"
                onClick={() => {
                  search('')
                  setFilter(0)
                  if (selected) setParams({})
                }}
              >
                {t.reset}
              </button>
            </Empty>
          )}
        </>
      )}
    </div>
  )
}

export function Exam(p: PageProps) {
  const navigate = useNavigate(),
    { state } = p
  const history = state.user?.course?.subject === 'kazakhstan-history'
  if (history && !state.examReady && historyNotesOnly(state.topics)) return (
    <Empty icon={<BookOpen />} title={lesson.historyNotes} subtitle={lesson.historyNotesHint}>
      <Link className="btn primary" to="/learn">{t.toLearn}<ArrowRight size={16} /></Link>
    </Empty>
  )
  if (state.user?.course && !history && state.user.course.subject !== 'informatics')
    return (
      <Empty icon={<FileQuestion />} title={selectedTitle(state) || t.exam} subtitle={t.subjectExamPending} />
    )
  const specs = [
    [FileQuestion, history ? 20 : 40, t.questions],
    [Clock3, history ? 40 : 80, t.minutes],
    [Trophy, history ? 20 : 50, t.points],
  ] as const
  return (
    <div className="page-flow">
      <Resume state={state} />
      {state.miniReady && (
        <section className="panel inset">
          <h2>
            {lesson.mini} · {lesson.miniTitle}
          </h2>
          <p className="subtle">{lesson.miniHint}</p>
          <Link className="btn primary" to="/play/test">
            {lesson.mini}
            <ChevronRight size={17} />
          </Link>
        </section>
      )}
      <div className="panel exam-main">
        <div className="exam-head">
          <div>
            <span className="eyebrow">{history ? t.historyLead : t.examLead}</span>
            <h1>{history ? t.historyExam : t.subject}</h1>
          </div>
          <OrbitArt src="/clock.webp" />
        </div>
        <div className="exam-specs">
          {specs.map(([Icon, v, title]) => (
            <div key={title}>
              <Icon />
              <b>{v}</b>
              <span>{title}</span>
            </div>
          ))}
        </div>
        <div className="exam-action">
          {history && state.examReady && <div><strong>{t.historyScope}</strong><small>{t.historyHint}</small></div>}
          {!state.examReady && (
            <div>
              <strong>{t.examEmpty}</strong>
              <small>{t.examHint}</small>
            </div>
          )}
          <button
            className="btn primary"
            disabled={!state.examReady || !!state.active}
            onClick={() => (state.user ? navigate('/play/exam', { state: { startExam: true } }) : p.login())}
          >
            {history ? t.historyStart : t.examStart}
            <ArrowRight size={17} />
          </button>
        </div>
      </div>
      {history && <HistoryDates state={state} />}
      <div className="home-grid exam-info">
        <section className="panel">
          <h2>{t.examGuide}</h2>
          <ul>
            {(history ? t.historyRules : t.examRules).map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </section>
        <section className="panel">
          <h2>{t.structure}</h2>
          {(history ? t.historyParts : [t.single, t.context, t.pairs, t.many]).map((label, i) => (
            <div className="pair" key={label}>
              {label}
              <b>{i ? 5 : history ? 10 : 25}</b>
            </div>
          ))}
        </section>
      </div>
      <Link className="text-link" to="/results">
        <History size={18} />
        {t.history}
        <ChevronRight size={15} />
      </Link>
    </div>
  )
}

export function Stats({ state }: PageProps) {
  const [period, select] = useState(1)
  const history = state.history.filter(
    (r) => period === 3 || Date.parse(r.finishedAt) >= Date.now() - [7, 30, 90][period] * 86400000,
  )
  const total = history.reduce((n, r) => n + r.maxScore, 0),
    score = history.reduce((n, r) => n + r.score, 0)
  const items = history.reduce((n, r) => n + r.items.length, 0),
    seconds = history.reduce((n, r) => n + r.seconds, 0)
  const goals = (state.skills ?? []).filter((v) => v.percent !== null && v.percent < 75).slice(0, 3)
  const upcoming = remaining(state)
  return (
    <div className="page-flow">
      <Coach state={state}/>
      <Choices active={period}>
        {t.periods.map((label, i) => (
          <button key={label} onClick={() => select(i)} aria-pressed={i === period}>
            {label}
          </button>
        ))}
      </Choices>
      <div className="metrics">
        {(
          [
            [ChartNoAxesColumn, t.correct, total ? Math.round((100 * score) / total) + '%' : t.emptyMark],
            [ListChecks, t.attempts, history.length],
            [Clock3, t.avgTime, items ? Math.round(seconds / items) + ' ' + t.seconds : t.emptyMark],
          ] as const
        ).map(([Icon, label, value]) => (
          <div className="panel" key={label}>
            <Icon />
            <span>{label}</span>
            <b key={period}>{value}</b>
          </div>
        ))}
      </div>
      <div className="home-grid">
        <div className="panel inset">
          <div className="section-head">
            <h2>{t.history}</h2>
            <Link className="text-link" to="/results">
              {t.allResults}
              <ChevronRight size={16} />
            </Link>
          </div>
          {history.length ? (
            history.slice(0, 6).map((r) => (
              <Link className="pair" key={r.id} to={'/results/' + r.id}>
                <div>
                  <strong>{r.title}</strong>
                  <small>{fmt(new Date(r.finishedAt))}</small>
                </div>
                <b>
                  {r.score}/{r.maxScore}
                </b>
              </Link>
            ))
          ) : (
            <div className="small-empty">
              <History />
              <b>{t.noHistory}</b>
              <p>{t.noHistoryHint}</p>
            </div>
          )}
        </div>
        <section className="panel inset">
          <div className="section-head">
            <h2>{selectedTitle(state) || t.subject}</h2>
            <Target />
          </div>
          <div className="pair">
            {t.completed}
            <b>{state.topics.length ? state.read.length + ' / ' + state.topics.length : t.emptyMark}</b>
          </div>
          <div className="bar">
            <i style={{ width: (100 * state.read.length) / Math.max(1, state.topics.length) + '%' }} />
          </div>
          <div className="pair">
            {t.level}
            <strong>{state.level || t.levelEmpty}</strong>
          </div>
          {!state.level && <p className="subtle">{t.levelInfo}</p>}
        </section>
      </div>
      <section className="panel inset">
        <h2>{t.suggest}</h2>
        <p className="subtle">{t.skillPolicy}</p>
        {!!state.skills?.length && (
          <details>
            <summary>{t.allSkills}</summary>
            {state.skills.map((v) => (
              <Link className="pair" key={v.id} to={'/lesson/' + v.topicId}>
                <span>
                  {v.title} · n = {v.n}
                </span>
                <b>{v.percent === null ? t.tooFew : v.percent + '%'}</b>
              </Link>
            ))}
          </details>
        )}
        {goals.length ? (
          goals.map((r) => (
            <Link className="pair" key={r.id} to={'/lesson/' + r.topicId}>
              <b>{r.title}</b>
              <span>
                {r.percent}% · {t.repeat} →
              </span>
            </Link>
          ))
        ) : upcoming ? (
          <Link className="pair" to={'/lesson/' + upcoming.id}>
            {t.suggestNew}
            <b>{upcoming.title} →</b>
          </Link>
        ) : (
          <p className="subtle">{state.topics.length ? t.suggestComplete : t.suggestDesc}</p>
        )}
      </section>
    </div>
  )
}
