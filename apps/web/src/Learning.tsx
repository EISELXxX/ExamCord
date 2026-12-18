import {formSizes,practiceUrl,lastResult,nextForm} from './variants'
import { capture, canDeliver } from './session'
import { enqueue, inspect, drain, type ReviewEvent } from './outbox'
import { stale } from './api'
import { Rich } from './Rich'
import { LessonMaterials } from './LessonMaterials'
import { ReferenceLauncher } from './InfoReference'
import { SectionArt } from './SectionArt'
import { TopicNeighbors, SectionSiblings, periodPath, sectionPath } from './HistoryNotes'
import { HistoryCard, HistoryPractice, HistoryQuestion, MatchChoices, QuizPace, dateTitle, datesHint, formats, historyCode, paceHint } from './HistoryPractice'
import { useLayoutEffect, useEffect, useRef, useState } from 'react'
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
import './lesson.css'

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

function LessonActions({ topic,history }: { topic: Topic;history:Result[] }) {
  return (
    <aside className="panel lr-lesson-actions variant-list">
      <h2>{t.practice}</h2>
      {topic.cards.length>0 && <Link className="lr-select-row" to={'/cards/'+topic.id}>
        <span className="lr-mini is-cards"><Layers size={20}/></span>
        <span>{t.cards}<small>{t.cardCount(topic.cards.length)}</small></span><ChevronRight size={17}/>
      </Link>}
      {(['quiz','test'] as const).map(mode=>{
        const sizes=formSizes(topic,mode)
        const Icon=mode==='quiz'?Zap:ListChecks
        const label=mode==='quiz'?t.quiz:t.test
        const next=nextForm(topic,mode,history)
        const done=sizes.filter((_,i)=>lastResult(history,topic.id,mode,i+1)).length
        return <details key={mode}>
          <summary className="lr-select-row">
            <span className={'lr-mini is-'+mode}><Icon size={20}/></span>
            <span>{mode==='quiz'?'Квизы':'Тесты'}<small>{sizes.length?'Пройдено '+done+' из '+sizes.length:t.later}</small></span>
            <ChevronDown size={17}/>
          </summary>
          <div className="variant-rows">
          {sizes.map((count,i)=>{
            const last=lastResult(history,topic.id,mode,i+1)
            return <Link key={i} className={next===i+1?'next-form':''} to={practiceUrl(topic.id,mode,i+1)}>
              <span>{mode==='quiz' && topic.code?.startsWith('KZH-') && formats[i] ? formats[i].name : label+' '+(i+1)}<small>{t.questionCount(count)}</small></span>
              {last?<small>{t.lastScore(last.score,last.maxScore)}</small>:next===i+1?<b>Начать →</b>:<ChevronRight size={15}/>}
            </Link>
          })}
          </div>
        </details>
      })}
    </aside>
  )
}

export function LessonPage({ state, login, update, toast }: PageProps) {
  const { id } = useParams()
  const location = useLocation()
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
  const reading = topic.subject === historyCode
  const practice = reading && !!(topic.quizCount || topic.testCount || topic.cards.length)
  const info = topic.subject === 'informatics'
  const read = state.read.includes(topicId)
  const saved = state.saved.includes(topicId)
  async function mark(action: 'read' | 'bookmark') {
    if (!state.user) return login()
    if (busy) return
    setBusy(true)
    try {
      update(await post<State>(action + '/', { topicId, saved:action==='bookmark'?!saved:undefined }))
    } catch (err) {
      if (!stale(err)) toast(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="lr-page">
      {info ? (
        <div className="lr-line ref-back">
          <Back to={sectionPath(topic.section)}>{t.learn}</Back>
          <ReferenceLauncher topics={state.topics} current={topic.code} />
        </div>
      ) : <Back to={reading ? periodPath(topic.section) : '/learn'}>{t.learn}</Back>}
      <div className={'lr-lesson-grid' + (info ? ' history-reading info-reading' : reading ? ' history-reading' : '')}>
        <article className="panel lr-article">
          <header>
            {info && <SectionArt code={topic.code} />}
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
          <LessonMaterials key={topic.id + location.search} topic={topic}
            startPractice={new URLSearchParams(location.search).get('practice') === '1'}
            bank={practice && <HistoryPractice topic={topic} state={state} />}>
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
                  <Link className={read ? 'btn primary' : 'btn'} to={practiceUrl(topic.id,'quiz',nextForm(topic,'quiz',state.history)||1)}>
                    {t.quiz}
                    <ArrowRight size={17} />
                  </Link>
                )}
              </footer>
            )}
          </LessonMaterials>
          {(reading || info) && <TopicNeighbors topic={topic} topics={state.topics} />}
        </article>
        {reading && !practice ? <SectionSiblings topic={topic} state={state} /> : info || practice ? (
          <div className="info-rail">
            <LessonActions topic={topic} history={state.history} />
            <SectionSiblings topic={topic} state={state} />
          </div>
        ) : <LessonActions topic={topic} history={state.history} />}
      </div>
    </div>
  )
}

export function ReviewSync({ state, refresh, toast }: PageProps) {
  const uid = state.user?.id
  const subject = state.user?.course?.subject
  const [reason, setReason] = useState('')
  const [, render] = useState(0)
  useEffect(() => {
    if (!uid) return
    const valid = capture()
    let cancelled = false,
      running = false,
      again = false
    const alive = () => !cancelled && valid()
    async function sync() {
      if (!alive() || !uid) return
      render((i) => i + 1)
      if (!subject || !navigator.onLine) return
      if (running) {
        again = true
        return
      }
      running = true
      try {
        const result = await drain(uid, subject, alive)
        if (!alive()) return
        setReason(result.reason)
        if (result.sent) {
          await refresh()
          if (alive() && !result.reason) toast(t.syncDone)
        }
      } finally {
        running = false
        if (alive()) {
          render((i) => i + 1)
          if (again) {
            again = false
            void sync()
          }
        }
      }
    }
    const changed = (e: StorageEvent) => {
      if (!e.key?.startsWith('ent.review.v1.' + uid + '.') || !alive()) return
      render((i) => i + 1)
      if (!e.newValue) void refresh()
    }
    const events = ['online', 'focus', 'orbit:queued']
    window.addEventListener('storage', changed)
    for (const name of events) window.addEventListener(name, sync)
    const timer = window.setInterval(() => {
      if (inspect(uid).rows.some((x) => x.status === 'pending' && x.subject === subject)) void sync()
    }, 60000)
    void sync()
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener('storage', changed)
      for (const name of events) window.removeEventListener(name, sync)
    }
  }, [uid, subject, refresh, toast, state.user?.session])
  if (!uid) return null
  const { rows, blocked, damaged } = inspect(uid)
  if (!rows.length && !damaged && !blocked) return null
  const pending = rows.filter((x) => x.status === 'pending' && x.subject === subject).length
  const codes = new Set(rows.map((x) => x.reason).filter(Boolean))
  if (damaged) codes.add('invalid')
  if (blocked) codes.add('storage')
  if (reason) codes.add(reason)
  if (rows.some((x) => x.subject !== subject)) codes.add('other')
  return (
    <div className="notice review-status" role="status">
      <span>
        {t.unsent(rows.length + damaged)}{' '}
        {Array.from(codes)
          .map((code) => t.delivery[code as keyof typeof t.delivery] || t.delivery.invalid)
          .join(' ')}
      </span>
      {pending > 0 && (
        <button onClick={() => window.dispatchEvent(new Event('orbit:queued'))}>{t.retry}</button>
      )}
    </div>
  )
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
  const [valid] = useState(() => capture())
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
  function rate(rating: number) {
    if (busy || !owner || !review || !back) return
    setBusy(true)
    const event: ReviewEvent = {
      subject,
      cardId: card.id,
      revision:card.revision,
      rating,
      eventId: crypto.randomUUID(),
      at: new Date().toISOString(),
    }
    if (!valid() || !canDeliver(owner, subject)) {
      setBusy(false)
      return
    }
    if (!enqueue(owner, event)) {
      setBusy(false)
      toast(t.noSpace)
      return
    }
    window.dispatchEvent(new Event('orbit:queued'))
    if (!navigator.onLine) toast(t.syncLater)
    setBusy(false)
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
        <div key={card.id} className={subject === historyCode ? 'lr-deal kz-card-deal' : 'lr-deal'} data-back={retreat}>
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
                  {subject === historyCode && !review && <span> · {t.browse}</span>}
                </div>
                <div>
                  {subject === historyCode ?
                    <HistoryCard text={answer ? card.back : card.front} back={answer} /> :
                    <Rich text={answer ? card.back : card.front} />}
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
      key={(id ?? 'due') + '-' + props.state.user?.id + '-' + props.state.user?.course?.subject}
      topicId={id ? Number(id) : null}
      {...props}
    />
  )
}

function CardCollection({ topicId, state, toast, update, login }: PageProps & { topicId: number | null }) {
  const [all, setAll] = useState(topicId !== null)
  const [help, setHelp] = useState(false)
  const [running, setRunning] = useState(() => topicId !== null && state.topics.some(
    topic => topic.id === topicId && topic.subject === historyCode && topic.cards.length > 0,
  ))
  const [finished, setFinished] = useState(false)
  const owner = state.user?.id
  const subject = state.user?.course?.subject ?? ''
  const pending = new Set(
    owner
      ? inspect(owner)
          .rows.filter((r) => r.subject === subject && r.status === 'pending')
          .map((item) => item.cardId)
      : [],
  )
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
      {topicId !== null && (subject === historyCode
        ? <Back to={'/lesson/' + topicId + '?practice=1'}>{t.practice}</Back>
        : <Back to={'/lesson/' + topicId}>{t.backLesson}</Back>)}
      <Heading
        title={topicId !== null ? t.cards : t.review}
        detail={topicId !== null ? (subject === historyCode && running ? undefined : topics[0]?.title) : t.cardsSub}
        action={
          <button className="btn lr-help" onClick={() => setHelp(true)}>
            <CircleHelp size={17} />
            {t.how}
          </button>
        }
      />
      {!running && state.dailyLimit!==undefined && <section className="panel inset">
        <label className="pair">{t.dailyLimit}
          <select value={state.dailyLimit} onChange={async e=>{
            try{update(await post<State>('cards/limit/',{limit:Number(e.currentTarget.value)}))}
            catch(err){if(!stale(err))toast(errorText(err))}
          }}>{Array.from({length:21},(_,n)=><option key={n} value={n}>{n}</option>)}</select>
        </label>
        <p className="subtle">{t.cardBudget(state.repeatCount??0,state.introduced??0,state.newAvailable??0)}</p>
      </section>}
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

const routeFor = ({ topicId, mode, form }: Play) => '/play/' + mode + (topicId ? '/' + topicId : '') + (form && form>1?'?form='+form:'')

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
  const mini=mode==='test' && topicId===null
  const dates = mode === 'quiz' && topicId === null && user?.course?.subject === historyCode
  const form=Number(new URLSearchParams(location.search).get('form')??1)
  const format = mode === 'quiz' && topic?.code?.startsWith('KZH-') ? formats[form-1] : undefined
  const available = dates ? state.historyDateForms?.includes(form) : mini?state.miniReady:exam ? state.examReady : topic && (mode==='quiz'||mode==='test') && formSizes(topic,mode)[form-1]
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
    inflight.current ??= post<Play>('attempts/start/', { mode, form, purpose:dates?'dates':mini?'mini':undefined,topicId: topicId ?? undefined })
    inflight.current
      .then((play) => {
        if (stale) return
        latest.current.update({ ...latest.current.state, active: play })
        if (location.state?.startExam) navigate(routeFor(play), { replace: true, state: null })
      })
      .catch((e) => {
        if (!stale && !(e instanceof Error && e.message === 'stale')) setFailure(errorText(e))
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
  }, [requested, active, user?.id, mode, form,mini,dates,topicId, !!available, location.state?.startExam, navigate])

  if (active && active.mode === mode && active.topicId === topicId && (active.form??1)===form) {
    return <Session key={active.id} {...props} play={active} />
  }
  const back = exam ? '/exam' : topic ? '/lesson/' + topicId + (topic.subject === historyCode ? '?practice=1' : '') : '/learn'
  return (
    <div className="lr-page">
      <Back to={back}>{exam ? t.backExam : topic ? t.backLesson : t.learn}</Back>
      <Heading title={dates ? 'Тренажёр хронологии' : mini?t.mini:mode==='quiz'?t.quiz+' '+form:mode==='test'?t.test+' '+form:t[mode]} detail={topic?.title} />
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
          title={dates ? dateTitle(form) : mini?t.miniTitle:exam ? t.examReady : format?.name ?? topic!.title}
          text={!user ? t.needAccount : dates ? datesHint : format ? t.quizHint + ' ' + paceHint(format.seconds) : mini?t.miniHint:exam ? t.timed : mode === 'quiz' ? t.quizHint : t.testHint}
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
  const history = play.subject === historyCode
  const format = history && quiz && topicId && state.topics.find(item => item.id===topicId)?.code?.startsWith('KZH-')
    ? formats[(play.form ?? 1)-1] : undefined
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
  const nowLeft = () => (deadline ? Math.max(0, Math.ceil((Date.parse(deadline) - Date.now()) / 1000)) : null)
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
      if (stale(error)) return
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
      void refresh()
    } catch (e) {
      if (stale(e)) return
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
          <span className="eyebrow">{format?.name ?? (play.purpose==='mini'?t.mini:t[mode])}</span>
          <h1>{play.title}</h1>
        </div>
        {seconds !== null && (
          <span className={'lr-clock' + (seconds <= 300 ? ' is-low' : '')} role="timer" aria-label={t.timer}>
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
          {format && !feedback && <QuizPace key={q.id} seconds={format.seconds} />}
          <div className="lr-change" key={q.id} data-back={backward}>
            {history ? <HistoryQuestion question={q} /> : <QuestionBody question={q} />}
            <p className="lr-instruction">{t.kind[q.kind]}</p>
            {history && q.kind === 'matching' ?
              <MatchChoices q={q} answer={answer} choose={choose} disabled={locked || !!feedback} correct={feedback?.correct}/> :
            <Options
              q={q}
              answer={answer}
              choose={choose}
              disabled={locked || !!feedback}
              correct={feedback?.correct}
            />}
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
            <button className="btn" disabled={locked || failed || index === 0} onClick={() => go(index - 1)}>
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
                {result.purpose==='mini'?t.mini:t[result.mode]} · {t.date(result.finishedAt)}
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
        detail={(result.purpose==='mini'?t.mini:t[result.mode]) + ' · ' + t.date(result.finishedAt)}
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
              {result.subject === historyCode ? <HistoryQuestion question={item} /> : <QuestionBody question={item} />}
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
        {result.subject === historyCode && result.topicId && (
          <Link className="btn" to={'/lesson/' + result.topicId + '?practice=1'}>
            <ListChecks size={17} />{t.practice}
          </Link>
        )}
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
