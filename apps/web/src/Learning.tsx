import { lazy, Suspense, useLayoutEffect, useEffect, useRef, useState } from 'react'
import { Choices, usePopup } from './motion'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircleX,
  ClipboardCheck,
  Clock3,
  History,
  Layers,
  ListChecks,
  LoaderCircle,
  RotateCcw,
  Timer,
  X,
  Zap,
} from 'lucide-react'
import { post } from './api'
import type { Mode, PageProps, Play, Question, Result, State, Topic } from './api'
import { ru as t } from './learning.ru'
import './learning.css'

// A blank course should not download the parser, formula fonts or the math renderer.
const Markdown = lazy(async () => {
  const [{ default: Renderer }, { default: gfm }, { default: math }, { default: katex }] =
    await Promise.all([
      import('react-markdown'),
      import('remark-gfm'),
      import('remark-math'),
      import('rehype-katex'),
      import('katex/dist/katex.min.css'),
    ])
  return {
    default: function Rich({ text }: { text: string }) {
      return (
        <Renderer
          skipHtml
          remarkPlugins={[gfm, math]}
          rehypePlugins={[[katex, { trust: false, throwOnError: false }]]}
          components={{
            a: ({ href, children }) => (
              <a href={href} rel="noopener noreferrer" target="_blank">
                {children}
              </a>
            ),
            img: ({ src, alt }) =>
              typeof src === 'string' && /^\/(?![/\\])/.test(src) ? (
                <img src={src} alt={alt || ''} loading="lazy" />
              ) : (
                <span>{alt}</span>
              ),
            table: ({ children }) => (
              <div className="lr-table">
                <table>{children}</table>
              </div>
            ),
          }}
        >
          {text}
        </Renderer>
      )
    },
  }
})

function Rich({ text }: { text: string }) {
  if (!text) return null
  const fallback = <span className="lr-plain">{text}</span>
  return (
    <div className="lr-rich">
      {/[#*$_\x60~\[\]|\n]/.test(text) ? (
        <Suspense fallback={fallback}>
          <Markdown text={text} />
        </Suspense>
      ) : (
        fallback
      )}
    </div>
  )
}

const errorText = (e: unknown) =>
  e instanceof Error && Object.hasOwn(t.errors, e.message)
    ? t.errors[e.message as keyof typeof t.errors]
    : t.failed

function Heading({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <header className="lr-heading">
      <div>
        <h1 className="page-title">{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
      {action}
    </header>
  )
}

function Back({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="lr-back" to={to}>
      <ArrowLeft size={17} />
      {children}
    </Link>
  )
}

function Blank({
  title,
  text,
  icon = 'topic',
  children,
}: {
  title: string
  text: string
  icon?: 'topic' | 'cards' | 'result' | 'done' | 'play'
  children?: ReactNode
}) {
  const Icon = {
    topic: BookOpen,
    cards: Layers,
    result: ClipboardCheck,
    done: CheckCheck,
    play: ListChecks,
  }[icon]
  const art = { topic: 'book', cards: 'deck', play: 'clock', done: '', result: '' }[icon]
  return (
    <div className={'panel lr-blank lr-' + icon}>
      {art ? (
        <img src={'/' + art + '.webp'} className="lr-art" width={108} height={108} alt="" />
      ) : (
        <div aria-hidden="true" className="lr-emblem">
          <Icon size={36} strokeWidth={1.7} />
        </div>
      )}
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="lr-actions">
        {children ?? (
          <Link className="btn primary" to="/learn">
            {t.learn}
            <ArrowRight size={17} />
          </Link>
        )}
      </div>
    </div>
  )
}

function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const { props, dismiss } = usePopup(close)
  return (
    <dialog {...props} className="lr-modal" aria-labelledby="lr-modal-title">
      <div className="lr-modal-content">
        <div className="lr-line">
          <h2 id="lr-modal-title">{title}</h2>
          <button type="button" className="icon-btn" aria-label={t.close} onClick={dismiss}>
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

function Waiting() {
  return <LoaderCircle aria-hidden size={18} className="lr-spin" />
}

function LessonActions({ topic }: { topic: Topic }) {
  const choices = [
    { key: 'cards', label: t.cards, icon: Layers, count: topic.cards.length, to: '/cards/' + topic.id },
    { key: 'quiz', label: t.quiz, icon: Zap, count: topic.quizCount, to: '/play/quiz/' + topic.id },
    { key: 'test', label: t.test, icon: ListChecks, count: topic.testCount, to: '/play/test/' + topic.id },
  ]
  return (
    <aside className="panel lr-lesson-actions">
      <h2>{t.practice}</h2>
      {choices.map(({ key, label, icon: Icon, count, to }) => {
        const row = (
          <>
            <span className={'lr-mini is-' + key}>
              <Icon size={20} />
            </span>
            <span>
              {label}
              <small>
                {count ? (key === 'cards' ? t.cardCount(count) : t.questionCount(count)) : t.later}
              </small>
            </span>
            {count > 0 && <ChevronRight size={17} />}
          </>
        )
        return count > 0 ? (
          <Link key={key} className="lr-select-row" to={to}>
            {row}
          </Link>
        ) : (
          <div key={key} className="lr-select-row is-disabled">
            {row}
          </div>
        )
      })}
    </aside>
  )
}

export function LessonPage({ state, login, update, toast }: PageProps) {
  const { id } = useParams()
  const topic = state.topics.find((v) => v.id === Number(id))
  const [busy, setBusy] = useState(false)
  if (!topic)
    return (
      <div className="lr-page">
        <Heading title={t.lesson} />
        <Blank title={t.unavailable} text={t.unpublished} />
      </div>
    )
  const topicId = topic.id
  const read = state.read.includes(topicId)
  const saved = state.saved.includes(topicId)
  async function mark(action: 'read' | 'bookmark') {
    if (!state.user) return login()
    if (busy) return
    setBusy(true)
    try {
      update(await post<State>(action + '/', { topicId }))
    } catch (err) {
      toast(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="lr-page">
      <Back to="/learn">{t.learn}</Back>
      <div className="lr-lesson-grid">
        <article className="panel lr-article">
          <header>
            <div className="lr-line">
              <span className="eyebrow">{topic.section || t.lesson}</span>
              <button
                className={'icon-btn lr-bookmark' + (saved ? ' is-saved' : '')}
                disabled={busy}
                aria-label={saved ? t.removeSaved : t.addSaved}
                aria-pressed={saved}
                onClick={() => mark('bookmark')}
              >
                <Bookmark size={20} fill={saved ? 'currentColor' : 'none'} />
              </button>
            </div>
            <h1 className="page-title">{topic.title}</h1>
            {topic.description && <p>{topic.description}</p>}
          </header>
          <Rich text={topic.body || t.noLesson} />
          {topic.body && (
            <footer className="lr-actions">
              <button
                className={read ? 'btn lr-done-btn' : 'btn primary'}
                onClick={() => mark('read')}
                disabled={read || busy}
              >
                <CircleCheck size={17} />
                {read ? t.read : t.markRead}
              </button>
              {topic.quizCount > 0 && (
                <Link className={read ? 'btn primary' : 'btn'} to={'/play/quiz/' + id}>
                  {t.quiz}
                  <ArrowRight size={17} />
                </Link>
              )}
            </footer>
          )}
        </article>
        <LessonActions topic={topic} />
      </div>
    </div>
  )
}

type ReviewEvent = { eventId: string; cardId: number; rating: number; at: string; subject?: string }
const queuePrefix = (uid: number) => 'ent.review.v1.' + uid + '.'
function queued(uid: number, subject: string) {
  const events: ReviewEvent[] = []
  try {
    const prefix = queuePrefix(uid)
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue
      const value = localStorage.getItem(key)
      if (!value) continue
      const item = JSON.parse(value) as ReviewEvent
      if ((item.subject ?? 'informatics') === subject) events.push(item)
    }
  } catch {
    /* Browser storage can be unavailable in a private tab. */
  }
  return events.sort((a, b) => a.at.localeCompare(b.at) || a.eventId.localeCompare(b.eventId))
}

export function ReviewSync({ state, refresh, toast }: PageProps) {
  const uid = state.user?.id
  const subject = state.user?.course?.subject
  const callbacks = useRef({ refresh, toast })
  useEffect(() => {
    callbacks.current = { refresh, toast }
  }, [refresh, toast])
  useEffect(() => {
    if (uid == null || !subject) return
    let cancelled = false
    let running = false
    const sync = async () => {
      if (running || !navigator.onLine || cancelled) return
      running = true
      let sent = 0
      try {
        for (const item of queued(uid, subject)) {
          if (cancelled) break
          try {
            await post<State>('review/', { ...item, subject, ownerId: uid })
            localStorage.removeItem(queuePrefix(uid) + item.eventId)
            sent++
          } catch (e) {
            if (e instanceof Error && ['invalid', 'empty'].includes(e.message)) {
              // An archived card cannot be scheduled. Keep other pending cards moving.
              localStorage.removeItem(queuePrefix(uid) + item.eventId)
              callbacks.current.toast(t.archived)
              continue
            }
            break
          }
        }
        if (sent && !cancelled) {
          await callbacks.current.refresh()
          callbacks.current.toast(t.syncDone)
        }
      } catch {
        /* A later focus or reconnect will refresh state. */
      } finally {
        running = false
      }
    }
    void sync()
    window.addEventListener('online', sync)
    window.addEventListener('focus', sync)
    return () => {
      cancelled = true
      window.removeEventListener('online', sync)
      window.removeEventListener('focus', sync)
    }
  }, [uid, subject])
  return null
}

type CardWithTopic = Topic['cards'][number] & { topic: string }

function Deck({
  cards,
  review,
  owner,
  subject,
  onDone,
  update,
  toast,
}: {
  cards: CardWithTopic[]
  review: boolean
  owner?: number
  subject: string
  onDone: () => void
} & Pick<PageProps, 'update' | 'toast'>) {
  // Freeze the order for this session. Each accepted review changes the server's due list.
  const [deck] = useState(cards)
  const [index, setIndex] = useState(0)
  const [back, setBack] = useState(false)
  const [retreat, setRetreat] = useState(false)
  const flipTarget = useRef<HTMLButtonElement>(null)
  const followFocus = useRef(false)
  useLayoutEffect(() => {
    if (followFocus.current) flipTarget.current?.focus({ preventScroll: true })
    followFocus.current = false
  }, [back])
  const [busy, setBusy] = useState(false)
  const card = deck[index]
  function move(delta: number) {
    if (index + delta >= deck.length) {
      onDone()
      return
    }
    setBack(false)
    setRetreat(delta < 0)
    setIndex((i) => Math.max(i + delta, 0))
  }
  async function rate(rating: number) {
    if (busy || !owner || !review || !back) return
    setBusy(true)
    const event: ReviewEvent = {
      subject,
      cardId: card.id,
      rating,
      eventId: crypto.randomUUID(),
      at: new Date().toISOString(),
    }
    try {
      if (!navigator.onLine || queued(owner, subject).length > 0) throw Error('offline')
      update(await post<State>('review/', { ...event, ownerId: owner }))
    } catch (err) {
      if (!(err instanceof Error && err.message === 'offline')) {
        toast(errorText(err))
        return
      }
      try {
        localStorage.setItem(queuePrefix(owner) + event.eventId, JSON.stringify(event))
        toast(t.syncLater)
      } catch {
        toast(t.noSpace)
        return
      }
    } finally {
      setBusy(false)
    }
    move(1)
  }
  return (
    <div className="lr-session">
      <div className="lr-line">
        <span className="lr-session-title">{card.topic}</span>
        <span className="lr-count">{t.progress(index + 1, deck.length)}</span>
      </div>
      <progress aria-label={t.cards} value={index + 1} max={deck.length} />
      <div className="lr-stack">
        <div key={card.id} className="lr-deal" data-back={retreat}>
          <div className="lr-turn" data-answer={back} aria-live="polite">
            {[false, true].map((answer) => (
              <div
                className={'panel lr-flash' + (answer ? ' is-back' : '')}
                key={String(answer)}
                inert={answer !== back}
                aria-hidden={answer !== back}
              >
                <div className="lr-flash-label">
                  {answer ? <CircleCheck size={18} /> : <CircleHelp size={18} />}
                  {answer ? t.answer : t.front}
                </div>
                <div>
                  <Rich text={answer ? card.back : card.front} />
                </div>
                <button
                  ref={answer === back ? flipTarget : undefined}
                  className={answer ? 'btn' : 'btn primary'}
                  disabled={busy}
                  onClick={(event) => {
                    followFocus.current = event.currentTarget === document.activeElement
                    setBack((v) => !v)
                  }}
                >
                  <RotateCcw size={17} />
                  {answer ? t.flip : t.reveal}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
      {review ? (
        back && (
          <div className="lr-rating">
            <p>{busy ? <Waiting /> : t.rate}</p>
            <div>
              {t.ratings.map((label, i) => (
                <button className="btn" key={label} disabled={busy} onClick={() => rate(i + 1)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )
      ) : (
        <div className="lr-line">
          <button className="btn" disabled={index === 0} onClick={() => move(-1)}>
            <ChevronLeft size={17} />
            {t.previous}
          </button>
          <button className="btn" onClick={() => move(1)}>
            {index < deck.length - 1 ? t.more : t.finishCards}
            <ChevronRight size={17} />
          </button>
        </div>
      )}
    </div>
  )
}

export function CardsPage(props: PageProps) {
  const { id } = useParams()
  return (
    <CardCollection
      key={(id ?? 'due') + '-' + props.state.user?.id}
      topicId={id ? Number(id) : null}
      {...props}
    />
  )
}

function CardCollection({ topicId, state, toast, update, login }: PageProps & { topicId: number | null }) {
  const [all, setAll] = useState(topicId !== null)
  const [help, setHelp] = useState(false)
  const [running, setRunning] = useState(false)
  const [finished, setFinished] = useState(false)
  const owner = state.user?.id
  const subject = state.user?.course?.subject ?? ''
  const pending = new Set(owner ? queued(owner, subject).map((item) => item.cardId) : [])
  const topics = state.topics.filter((v) => topicId === null || topicId === v.id)
  const cards = topics.flatMap((topic) => topic.cards.map((card) => ({ ...card, topic: topic.title })))
  const byId = new Map(cards.map((c) => [c.id, c]))
  const due = state.due.filter((key) => !pending.has(key) && byId.has(key)).map((key) => byId.get(key)!)
  function switchView(value: boolean) {
    setAll(value)
    setRunning(false)
    setFinished(false)
  }
  return (
    <div className="lr-page">
      {topicId !== null && <Back to={'/lesson/' + topicId}>{t.backLesson}</Back>}
      <Heading
        title={topicId !== null ? t.cards : t.review}
        detail={topicId !== null ? topics[0]?.title : t.cardsSub}
        action={
          <button className="btn lr-help" onClick={() => setHelp(true)}>
            <CircleHelp size={17} />
            {t.how}
          </button>
        }
      />
      {cards.length > 0 && (
        <Choices active={all} className="lr-toggle">
          <button aria-pressed={!all} onClick={() => switchView(false)}>
            {t.today}
          </button>
          <button aria-pressed={all} onClick={() => switchView(true)}>
            {t.allCards}
          </button>
        </Choices>
      )}
      {running ? (
        <Deck
          owner={owner}
          subject={subject}
          review={!all}
          cards={all ? cards : due}
          toast={toast}
          update={update}
          onDone={() => {
            setRunning(false)
            setFinished(true)
          }}
        />
      ) : cards.length === 0 ? (
        <Blank title={t.emptyCards} text={t.cardsSoon} icon="cards" />
      ) : finished ? (
        <Blank
          icon="done"
          title={all ? t.deckDone : t.reviewDone}
          text={all ? t.browseHint : t.reviewDoneSub}
        >
          {all && (
            <button className="btn" onClick={() => setRunning(true)}>
              {t.reviewAgain}
            </button>
          )}
          <Link className="btn primary" to="/learn">
            {t.learn}
            <ArrowRight size={17} />
          </Link>
        </Blank>
      ) : !all && !owner ? (
        <Blank title={t.review} text={t.newCardsGuest} icon="cards">
          <button className="btn primary" onClick={login}>
            {t.signIn}
          </button>
          <button className="btn" onClick={() => switchView(true)}>
            {t.allCards}
          </button>
        </Blank>
      ) : !all && !due.length ? (
        <Blank title={t.allDone} text={t.allDoneSub} icon="done">
          <button className="btn" onClick={() => switchView(true)}>
            {t.allCards}
          </button>
          <Link className="btn primary" to="/learn">
            {t.learn}
            <ArrowRight size={17} />
          </Link>
        </Blank>
      ) : (
        <Blank
          title={t.cardCount(all ? cards.length : due.length)}
          text={all ? t.browseHint : t.reviewTitle}
          icon="cards"
        >
          <button className="btn primary" onClick={() => setRunning(true)}>
            {all ? t.browse : t.startReview}
            <ArrowRight size={17} />
          </button>
        </Blank>
      )}
      {all && topicId === null && !running && topics.some((v) => v.cards.length) && (
        <div className="panel lr-collection">
          {topics
            .filter((v) => v.cards.length)
            .map((v) => (
              <Link className="lr-select-row" key={v.id} to={'/cards/' + v.id}>
                <span className="lr-mini is-cards">
                  <Layers size={19} />
                </span>
                <span>
                  {v.title}
                  <small>{t.cardCount(v.cards.length)}</small>
                </span>
                <ChevronRight size={18} />
              </Link>
            ))}
        </div>
      )}
      {help && (
        <Modal title={t.how} close={() => setHelp(false)}>
          <ol className="lr-steps">
            {[t.howFirst, t.howSecond, t.howThird].map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </Modal>
      )}
    </div>
  )
}

function isAnswered(q: Question, answer: string[] = []) {
  return q.kind === 'matching' ? answer.filter(Boolean).length === (q.pairs?.length ?? 2) : !!answer.length
}

function matches(q: Question, a: string[], b: string[]) {
  return a.length === b.length && a.every((v, i) => (q.kind === 'matching' ? b[i] === v : b.includes(v)))
}

function answerText(q: Question, answer: string[]) {
  const option = (key: string) => q.options.find((o) => o.id === key)?.text ?? t.unanswered
  if (q.kind === 'matching')
    return q.pairs?.map((name, i) => name + ' → ' + option(answer[i])).join('\n\n') ?? t.unanswered
  return answer.length ? answer.map(option).join('\n\n') : t.unanswered
}

function QuestionBody({ question: q }: { question: Question }) {
  return (
    <>
      {!!q.context && (
        <div className="lr-context">
          <span className="eyebrow">{t.context}</span>
          <Rich text={q.context} />
        </div>
      )}
      <div className="lr-prompt">
        <Rich text={q.text} />
      </div>
    </>
  )
}

function Options({
  q,
  answer,
  choose,
  disabled,
  correct,
}: {
  q: Question
  answer: string[]
  choose: (a: string[]) => void
  disabled: boolean
  correct?: string[]
}) {
  if (q.kind === 'matching')
    return (
      <div className="lr-options">
        {q.pairs?.map((text, i) => (
          <div className="lr-pair" key={i}>
            <div id={'lr-pair-' + i}>
              <Rich text={text} />
            </div>
            <select
              aria-labelledby={'lr-pair-' + i}
              value={answer[i] || ''}
              disabled={disabled}
              onChange={(e) => {
                const selected = q.pairs!.map((_, n) => (n === i ? e.target.value : answer[n] || ''))
                choose(selected.some(Boolean) ? selected : [])
              }}
            >
              <option value="">{t.picker}</option>
              {q.options.map((o) => (
                <option value={o.id} key={o.id}>
                  {o.text}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
    )
  const multi = q.kind === 'multiple'
  return (
    <div className="lr-options" role="group" aria-label={t.kind[q.kind]}>
      {q.options.map((o, i) => {
        const selected = answer.includes(o.id)
        const cls = correct
          ? correct.includes(o.id)
            ? ' is-correct'
            : selected
              ? ' is-wrong'
              : ''
          : selected
            ? ' is-selected'
            : ''
        return (
          <div className={'lr-option' + cls} key={o.id}>
            <button
              type="button"
              aria-labelledby={'lr-option-' + i}
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => {
                choose(
                  multi
                    ? selected
                      ? answer.filter((id) => id !== o.id)
                      : [...answer, o.id]
                    : selected
                      ? []
                      : [o.id],
                )
              }}
            />
            <span className="lr-letter" aria-hidden>
              {String.fromCharCode(65 + i)}
            </span>
            <div id={'lr-option-' + i}>
              <Rich text={o.text} />
            </div>
            {correct?.includes(o.id) ? (
              <CircleCheck size={20} />
            ) : selected ? (
              correct ? (
                <CircleX size={20} />
              ) : (
                <Check size={20} />
              )
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

const routeFor = ({ topicId, mode }: Play) => '/play/' + mode + (topicId ? '/' + topicId : '')

export function PlayPage(props: PageProps) {
  const { mode, id } = useParams()
  const type = mode === 'quiz' || mode === 'test' || mode === 'exam' ? mode : undefined
  if (!type)
    return (
      <div className="lr-page">
        <Blank title={t.unavailablePlay} text={t.unavailablePlaySub} icon="play" />
      </div>
    )
  return (
    <PlayGate
      key={mode + '-' + id + '-' + props.state.user?.id}
      mode={type}
      topicId={id ? Number(id) : null}
      {...props}
    />
  )
}

function PlayGate({ mode, topicId, ...props }: PageProps & { mode: Mode; topicId: number | null }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { state, update, login } = props
  const { active, user } = state
  const topic = state.topics.find((v) => v.id === topicId)
  const exam = mode === 'exam'
  const available = exam ? state.examReady : topic && (mode === 'quiz' ? topic.quizCount : topic.testCount)
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [requested, setRequested] = useState(Boolean(exam && location.state?.startExam))
  const inflight = useRef<Promise<Play> | null>(null)
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  }, [props])
  useEffect(() => {
    if (!requested || active || !user || !available) return
    let stale = false
    setBusy(true)
    setFailure('')
    inflight.current ??= post<Play>('attempts/start/', { mode, topicId: topicId ?? undefined })
    inflight.current
      .then((play) => {
        if (stale) return
        latest.current.update({ ...latest.current.state, active: play })
        if (location.state?.startExam) navigate(routeFor(play), { replace: true, state: null })
      })
      .catch((e) => {
        if (!stale) setFailure(errorText(e))
      })
      .finally(() => {
        if (stale) return
        inflight.current = null
        setRequested(false)
        setBusy(false)
      })
    return () => {
      stale = true
    }
  }, [requested, active, user?.id, mode, topicId, !!available, location.state?.startExam, navigate])

  if (active && active.mode === mode && active.topicId === topicId) {
    return <Session key={active.id} {...props} play={active} />
  }
  const back = exam ? '/exam' : topic ? '/lesson/' + topicId : '/learn'
  return (
    <div className="lr-page">
      <Back to={back}>{exam ? t.backExam : topic ? t.backLesson : t.learn}</Back>
      <Heading title={t[mode]} detail={topic?.title} />
      {active ? (
        <Blank icon="play" title={t.active} text={t.activeHint}>
          <Link className="btn primary" to={routeFor(active)}>
            {t.resume}
            <ArrowRight size={17} />
          </Link>
        </Blank>
      ) : !available ? (
        <Blank title={t.unavailablePlay} text={t.unavailablePlaySub} icon="play" />
      ) : (
        <Blank
          icon="play"
          title={exam ? t.examReady : topic!.title}
          text={!user ? t.needAccount : exam ? t.timed : mode === 'quiz' ? t.quizHint : t.testHint}
        >
          {failure && (
            <div className="lr-error" role="alert">
              {failure}
            </div>
          )}
          <button
            className="btn primary"
            disabled={busy || (requested && !!user)}
            onClick={() => (user ? setRequested(true) : login())}
          >
            {busy && <Waiting />}
            {!user ? t.signIn : busy ? t.preparing : failure ? t.retry : t.start}
          </button>
        </Blank>
      )}
    </div>
  )
}

function clock(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map((v) => String(v).padStart(2, '0')).join(':')
}

function Session({ state, update, refresh, play }: PageProps & { play: Play }) {
  const navigate = useNavigate()
  const { mode, questions, answers, deadline, topicId } = play
  const quiz = mode === 'quiz'
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      questions.findIndex((q) => !isAnswered(q, answers[q.id])),
    ),
  )
  const [drafts, setDrafts] = useState<Record<string, string[]>>({})
  const [backward, setBackward] = useState(false)
  const [saving, setSaving] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [problem, setProblem] = useState('')
  const [failed, setFailed] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const nowLeft = () =>
    deadline ? Math.max(0, Math.ceil((Date.parse(deadline) - Date.now()) / 1000)) : null
  const [seconds, setSeconds] = useState(nowLeft)
  const expired = seconds === 0
  const completed = questions.filter((item) => isAnswered(item, answers[item.id])).length
  const remaining = questions.length - completed
  const submitted = useRef(false)
  const top = useRef<HTMLDivElement>(null)
  const q = questions[index]
  const answer = drafts[q.id] ?? answers[q.id] ?? []
  const feedback = play.feedback?.[q.id]
  const locked = saving || finishing || expired

  useEffect(() => {
    const tick = () => setSeconds(nowLeft())
    const connection = () => {
      setOnline(navigator.onLine)
      tick()
    }
    const timer = deadline ? window.setInterval(tick, 500) : undefined
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', connection)
      window.removeEventListener('offline', connection)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [deadline])

  async function send(next: string[]) {
    if (locked || feedback) return
    setSaving(true)
    setFailed(false)
    setProblem('')
    try {
      const response = await post<{ saved: true; feedback?: { correct: string[]; explanation: string } }>(
        'attempts/answer/',
        {
          attemptId: play.id,
          questionId: q.id,
          answer: next,
        },
      )
      const active: Play = { ...play, answers: { ...answers, [q.id]: next } }
      if (response.feedback) active.feedback = { ...play.feedback, [q.id]: response.feedback }
      update({ ...state, active })
    } catch (error) {
      if (error instanceof Error && error.message === 'expired') setSeconds(0)
      setProblem(error instanceof Error && error.message === 'offline' ? t.saveFailed : errorText(error))
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  function choose(next: string[]) {
    if (locked || feedback) return
    setDrafts({ ...drafts, [q.id]: next })
    if (!quiz) void send(next)
  }
  async function finish() {
    if (saving || finishing || (!expired && failed) || submitted.current) return
    submitted.current = true
    setConfirm(false)
    setFinishing(true)
    setProblem('')
    try {
      const result = await post<Result>('attempts/finish/', { attemptId: play.id })
      const history = [result, ...state.history.filter((v) => v.id !== result.id)]
      navigate('/results/' + result.id, { replace: true })
      update({ ...state, active: null, history })
      if (mode === 'exam') void refresh()
    } catch (e) {
      submitted.current = false
      setProblem(errorText(e))
      setFinishing(false)
    }
  }
  useEffect(() => {
    if (expired && !saving && online) void finish()
  }, [expired, saving, online])
  function go(next: number) {
    if (next === index || locked || failed) return
    setBackward(next < index)
    setIndex(next)
    setProblem('')
    top.current?.scrollIntoView({ block: 'start' })
    top.current?.focus({ preventScroll: true })
  }

  const isLast = index === questions.length - 1
  if (expired)
    return (
      <div className="lr-page">
        <Blank icon="play" title={t.elapsed} text={t.elapsedDetail}>
          {finishing ? (
            <Waiting />
          ) : (
            <>
              {problem && (
                <div role="alert" className="lr-error">
                  {problem}
                </div>
              )}
              <button
                className="btn primary"
                onClick={() => {
                  submitted.current = false
                  void finish()
                }}
              >
                {t.results}
              </button>
            </>
          )}
        </Blank>
      </div>
    )

  return (
    <div className="lr-page" ref={top} tabIndex={-1}>
      <div className="lr-line lr-session-head">
        <div>
          <span className="eyebrow">{t[mode]}</span>
          <h1>{play.title}</h1>
        </div>
        {seconds !== null && (
          <span
            className={'lr-clock' + (seconds <= 300 ? ' is-low' : '')}
            role="timer"
            aria-label={t.timer}
          >
            <Timer size={20} />
            {clock(seconds)}
          </span>
        )}
      </div>
      {!online && (
        <p className="lr-error" role="status">
          {t.noConnection}
        </p>
      )}
      <div className="lr-play-grid">
        <section className="panel lr-question">
          <div className="lr-line lr-q-head">
            <strong>
              {t.question} {t.progress(index + 1, questions.length)}
            </strong>
            <span className="lr-save" role="status">
              {saving ? (
                <>
                  <Waiting />
                  {t.saving}
                </>
              ) : failed ? (
                t.notSaved
              ) : answers[q.id]?.some(Boolean) ? (
                <>
                  <CheckCheck size={16} />
                  {t.completed}
                </>
              ) : null}
            </span>
          </div>
          <div className="lr-change" key={q.id} data-back={backward}>
            <QuestionBody question={q} />
            <p className="lr-instruction">{t.kind[q.kind]}</p>
            <Options
              q={q}
              answer={answer}
              choose={choose}
              disabled={locked || !!feedback}
              correct={feedback?.correct}
            />
          </div>
          {feedback && (
            <div
              className={'lr-feedback' + (matches(q, answer, feedback.correct) ? ' is-correct' : '')}
              role="status"
            >
              <strong>{matches(q, answer, feedback.correct) ? t.correct : t.correctAnswer}</strong>
              {!matches(q, answer, feedback.correct) && <Rich text={answerText(q, feedback.correct)} />}
              {feedback.explanation && <Rich text={feedback.explanation} />}
              {topicId && (
                <Link to={'/lesson/' + topicId} className="lr-back">
                  <BookOpen size={16} />
                  {t.openLesson}
                </Link>
              )}
            </div>
          )}
          {problem && (
            <div role="alert" className="lr-error">
              <CircleAlert size={17} />
              {problem}
              <button
                className="btn"
                disabled={locked}
                onClick={() => {
                  if (failed) void send(answer)
                  else {
                    submitted.current = false
                    void finish()
                  }
                }}
              >
                {t.retry}
              </button>
            </div>
          )}
          <footer className="lr-line">
            <button
              className="btn"
              disabled={locked || failed || index === 0}
              onClick={() => go(index - 1)}
            >
              <ChevronLeft size={17} />
              {t.previous}
            </button>
            {quiz && !feedback ? (
              <button
                className="btn primary"
                disabled={locked || !isAnswered(q, answer)}
                onClick={() => send(answer)}
              >
                {t.verify}
              </button>
            ) : (
              <button
                className="btn primary"
                disabled={locked || failed}
                onClick={() => (isLast ? setConfirm(true) : go(index + 1))}
              >
                {isLast ? t.finish : t.next}
                <ArrowRight size={16} />
              </button>
            )}
          </footer>
        </section>
        <aside className="panel lr-navigator">
          <div className="lr-line">
            <strong>{t.answered}</strong>
            <span className="lr-count">{t.progress(completed, questions.length)}</span>
          </div>
          <progress aria-label={t.answered} max={questions.length} value={completed} />
          <nav aria-label={t.navigator}>
            {questions.map((item, i) => {
              const done = isAnswered(item, answers[item.id])
              return (
                <button
                  key={item.id}
                  className={done ? 'is-answered' : ''}
                  aria-label={t.question + ' ' + (i + 1) + ', ' + (done ? t.completed : t.unanswered)}
                  aria-current={i === index ? 'step' : undefined}
                  disabled={locked || failed}
                  onClick={() => go(i)}
                >
                  {i + 1}
                </button>
              )
            })}
          </nav>
          <button className="btn" onClick={() => setConfirm(true)} disabled={locked || failed}>
            <ClipboardCheck size={17} />
            {t.finish}
          </button>
          {deadline && <p>{t.timed}</p>}
        </aside>
      </div>
      {confirm && (
        <Modal title={t.confirmTitle} close={() => setConfirm(false)}>
          <p>{remaining ? t.confirmMissing(remaining) : t.confirmDone}</p>
          {quiz && remaining > 0 && <p>{t.unsubmitted}</p>}
          <div className="lr-actions">
            <button className="btn" onClick={() => setConfirm(false)}>
              {t.cancel}
            </button>
            <button className="btn primary" disabled={locked || failed} onClick={() => void finish()}>
              {t.finish}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function HistoryList({ history }: { history: Result[] }) {
  return (
    <div className="panel lr-collection">
      {history.map((result) => {
        const Icon = { quiz: Zap, test: ClipboardCheck, exam: Timer }[result.mode]
        return (
          <Link key={result.id} to={'/results/' + result.id} className="lr-select-row">
            <span className={'lr-mini is-' + result.mode}>
              <Icon size={20} />
            </span>
            <span>
              {result.title}
              <small>
                {t[result.mode]} · {t.date(result.finishedAt)}
                {result.originalScore !== undefined && ' · ' + t.correctedKey}
              </small>
            </span>
            <span className="lr-count">{t.scoreOf(result.score, result.maxScore)}</span>
            <ChevronRight size={17} />
          </Link>
        )
      })}
    </div>
  )
}

function Breakdown({ result }: { result: Result }) {
  const [mistakes, setMistakes] = useState(false)
  const right = result.items.filter((q) => q.score === q.maxScore).length
  const errors = result.items.length - right
  const rate = result.maxScore ? Math.round((result.score / result.maxScore) * 100) : 0
  const score = t.scoreOf(result.score, result.maxScore)
  return (
    <>
      <Back to="/results">{t.results}</Back>
      <Heading
        title={result.title}
        detail={t[result.mode] + ' · ' + t.date(result.finishedAt)}
        action={
          <Link className="btn" to="/stats">
            {t.stats}
            <ArrowRight size={17} />
          </Link>
        }
      />
      <section className="panel lr-summary">
        <div>
          <span>{t.earned}</span>
          <strong>{score}</strong>
        </div>
        <div>
          <span>{t.accuracy}</span>
          <strong>{rate}%</strong>
        </div>
        <div>
          <span>{t.solved}</span>
          <strong>{t.progress(right, result.items.length)}</strong>
        </div>
        <div>
          <span>{t.time}</span>
          <strong>{t.seconds(result.seconds)}</strong>
        </div>
      </section>
      {result.originalScore !== undefined && (
        <div className="notice">
          <span>{t.correctedResult(t.scoreOf(result.originalScore, result.maxScore))}</span>
        </div>
      )}
      <div className="lr-line lr-analysis">
        <h2>{t.breakdown}</h2>
        <Choices active={mistakes} className="lr-toggle">
          <button aria-pressed={!mistakes} onClick={() => setMistakes(false)}>
            {t.all}
          </button>
          <button aria-pressed={mistakes} onClick={() => setMistakes(true)}>
            {t.mistakes} · {errors}
          </button>
        </Choices>
      </div>
      {mistakes && !errors && <p>{t.noMistakes}</p>}
      {result.items.map((item, i) => {
        const full = item.score === item.maxScore
        const partial = !full && item.score > 0
        if (mistakes && full) return null
        const Icon = full ? CircleCheck : partial ? CircleAlert : CircleX
        return (
          <details className="panel lr-detail" key={item.id}>
            <summary>
              <Icon
                size={20}
                className={full ? 'is-correct' : partial ? 'is-partial' : 'is-wrong'}
                aria-label={full ? t.correct : partial ? t.partial : t.incorrect}
              />
              <span>
                {t.question} {i + 1}
              </span>
              <span className="lr-count">{t.scoreOf(item.score, item.maxScore)}</span>
              <ChevronDown size={18} />
            </summary>
            <div>
              <QuestionBody question={item} />
              {item.originalScore !== undefined && (
                <p className="subtle">{t.correctedItem(t.scoreOf(item.originalScore, item.maxScore))}</p>
              )}
              <div className="lr-result-answer">
                <strong>{t.yourAnswer}</strong>
                <Rich text={answerText(item, item.answer)} />
              </div>
              {!full && (
                <div className="lr-result-answer is-correct">
                  <strong>{t.correctAnswer}</strong>
                  <Rich text={answerText(item, item.correct)} />
                </div>
              )}
              {item.explanation && (
                <div className="lr-result-answer">
                  <strong>{t.explain}</strong>
                  <Rich text={item.explanation} />
                </div>
              )}
            </div>
          </details>
        )
      })}
      <div className="lr-actions">
        {result.topicId && (
          <Link className="btn primary" to={'/lesson/' + result.topicId}>
            <BookOpen size={17} />
            {t.reviewMistakes}
          </Link>
        )}
        <Link className="btn" to="/learn">
          {t.learn}
          <ArrowRight size={17} />
        </Link>
      </div>
    </>
  )
}

export function ResultPage({ state }: PageProps) {
  const { id } = useParams()
  const result = state.history.find((v) => v.id === Number(id))
  if (id)
    return (
      <div className="lr-page">
        {result ? (
          <Breakdown result={result} key={result.id} />
        ) : (
          <Blank title={t.noResult} text={t.noResultSub} icon="result">
            <Link className="btn primary" to="/results">
              <History size={17} />
              {t.results}
            </Link>
          </Blank>
        )}
      </div>
    )
  return (
    <div className="lr-page">
      <Heading
        title={t.results}
        detail={t.resultsSub}
        action={
          <Link className="btn" to="/stats">
            {t.stats}
            <ArrowRight size={17} />
          </Link>
        }
      />
      {state.history.length > 0 ? (
        <HistoryList history={state.history} />
      ) : (
        <Blank title={t.emptyHistory} text={t.historyHint} icon="result" />
      )}
    </div>
  )
}
