import { useState, useEffect, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { X, ArrowRight, Compass } from 'lucide-react'
import {
  post,
  type State,
  type PageProps,
  type Track,
  selectedTitle,
} from './api'
import { usePopup } from './motion'
import { allocate } from './planner'
import { Rich } from './Rich'
import { t } from './ru'
import './start.css'

const tracks: Record<Track, string[]> = {
  infomat: ['informatics', 'mathematics'],
  law_history: ['law', 'world-history'],
  chem_bio: ['chemistry', 'biology'],
  geo_bio: ['geography', 'biology'],
}
const labels: Record<string, string> = {
  informatics: 'Информатика',
  mathematics: 'Математика',
  law: 'Основы права',
  'world-history': 'Всемирная история',
  biology: 'Биология',
  chemistry: 'Химия',
  geography: 'География',
  'kazakhstan-history': 'История Казахстана',
  'reading-literacy': 'Грамотность чтения',
  'math-literacy': 'Мат. грамотность',
}

const titles = ['О тебе', 'Твоё направление', 'Цель на ЕНТ']
export type Intake = {
  track: Track
  grade: string
  language: string
  year: number
  bio: string
  university: string
  major: string
  funding: string
  last: number | null
  minimum: number
  target: number
  date: string | null
  favorite: string
}
type Score = { topic: number; correct: number; total: number }
export type Placement = {
  pending: boolean
  token?: string
  result: { rows: Score[]; at: string } | null
}
type Run = {
  token: string
  answers: Record<string, string>
  questions: {
    title: string
    text: string
    options: { id: string; text: string }[]
  }[]
}
type Review = {
  text: string
  chosen: string
  correct: string
  explanation: string
}
function Sheet({
  title,
  close,
  children,
  delay = 0,
}: {
  title: string
  close: () => void
  children: ReactNode
  delay?: number
}) {
  const [left, set] = useState(delay)
  useEffect(() => {
    if (!left) return
    const id = window.setTimeout(() => set(left - 1), 1000)
    return () => clearTimeout(id)
  }, [left])
  const { props } = usePopup(close)
  return (
    <dialog
      {...props}
      aria-label={title}
      className="start-sheet"
      onCancel={(e) => {
        e.preventDefault()
        if (!left) close()
      }}
      onClick={(e) => {
        if (!left && e.target === e.currentTarget) close()
      }}
    >
      <div className="dialog-body">
        <div className="section-head">
          <h2>{title}</h2>
          <button
            className="icon-btn bare"
            disabled={left > 0}
            aria-label={t.close}
            onClick={close}
          >
            {left || <X />}
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Welcome({
  done,
}: {
  done: (mode?: 'auth' | 'register') => void
}) {
  return (
    <Sheet delay={5} title="Знакомься, ENTcord" close={() => done()}>
      <div className="start-hero">
        <div>
          <b>ЕНТ по предметам</b>
          <p>
            Конспекты, учебники и тесты в одном месте. Выбирай любую тему и
            занимайся в своём темпе.
          </p>
        </div>
        <img src="/orbit.webp" alt="" />
      </div>
      <p>
        Нужно освежить тему после урока? Открой конспект, сверься с учебником и
        проверь себя на заданиях. Для быстрого повторения есть карточки.
      </p>
      <p className="subtle">
        Сейчас идёт закрытая бета. Доступ к материалам выдаётся отдельно.
      </p>
      <div className="start-actions">
        <button className="btn" onClick={() => done('auth')}>
          Войти
        </button>
        <button className="btn primary" onClick={() => done('register')}>
          Создать аккаунт <ArrowRight size={16} />
        </button>
      </div>
    </Sheet>
  )
}
function initial(s: State): Intake {
  const u = s.user!,
    a = u.intake,
    plan = u.planner?.plan
  const old = a && 'track' in a ? a : null
  return {
    grade: '11',
    language: 'ru',
    bio: '',
    university: '',
    major: '',
    funding: 'unknown',
    last: null,
    minimum: 75,
    favorite: '',

    ...old,
    track: u.track || old?.track || 'infomat',
    year:
      Number(plan?.date?.slice(0, 4)) ||
      old?.year ||
      new Date().getFullYear() + 1,
    date: plan ? plan.date || null : old?.date || null,
    target: plan?.target ?? old?.target ?? 110,
  }
}

export function Journey({
  state,
  update,
  settings,
}: {
  settings: boolean
  state: State
  update: PageProps['update']
}) {
  const u = state.user!,
    data = u.planner
  const [mode, show] = useState<'survey' | 'diagnosis' | ''>(() =>
    settings && u.intake && !Object.keys(u.intake).length && !state.active
      ? 'survey'
      : '',
  )
  const [step, go] = useState(0),
    [a, set] = useState(() => initial(state))
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  const patch = (p: Partial<Intake>) => {
    set({ ...a, ...p })
    fail('')
  }
  const subjects = [
    ...tracks[a.track],
    'kazakhstan-history',
    'reading-literacy',
    'math-literacy',
  ]
  const [run, load] = useState<Run | null>(null),
    [idx, index] = useState(0),
    [review, check] = useState<Review[]>([])
  const result = u.placement?.result
  useEffect(() => {
    if (mode !== 'diagnosis' || !result || run || !u.course) return
    let live = true
    post<{ review: Review[] }>('placement/', {
      action: 'review',
      subject: u.course.subject,
    })
      .then((r) => {
        if (live) check(r.review)
      })
      .catch(() => {
        if (live)
          fail('Не удалось загрузить разбор. Открой диагностику ещё раз.')
      })
    return () => {
      live = false
    }
  }, [mode, result?.at, run?.token, u.course?.subject])
  const ready = !!u.course && state.topics.some((x) => x.quizCount >= 2)
  const title = (id: number) => state.topics.find((x) => x.id === id)?.title
  function close() {
    set(initial(state))
    show('')
    fail('')
    load(null)
  }
  async function save(skip = false) {
    wait(true)
    fail('')
    try {
      const plan = data?.plan
      const sync =
        !!data &&
        (!plan || plan.target !== a.target || plan.date !== (a.date || ''))
      const next = {
        target: a.target,
        locked: plan?.locked ?? Array(5).fill(false),
        scores: plan?.scores ?? Array(5).fill(0),
        manual: plan?.manual ?? Array(5).fill(null),
        date: a.date || '',
      }
      if (sync && !skip) {
        const scores = allocate(
          data.rows,
          next,
          data.rows.map((r) => (r.max * a.target) / 140),
        )
        if (!scores) {
          fail(
            'Цель несовместима с закреплёнными баллами. Измени цель или разблокируй предметы в планировщике.',
          )
          return
        }
        next.scores = scores
      }
      const s = await post<State>(
        'survey/',
        skip ? { skip } : { ...a, sync, plan: next, version: data?.version },
      )
      update(s)
      close()
      set(initial(s))
    } catch (e) {
      fail(
        (e as Error).message === 'conflict'
          ? 'План уже изменён. Обнови страницу.'
          : 'Не удалось сохранить. Проверь соединение и введённые данные.',
      )
    } finally {
      wait(false)
    }
  }
  async function act(action: string, choice?: string) {
    wait(true)
    fail('')
    try {
      const body = {
        action,
        choice,
        index: idx,
        token: run?.token || u.placement?.token,
        subject: u.course?.subject,
      }
      if (action === 'finish') {
        const r = await post<{ state: State; review: Review[] }>(
          'placement/',
          body,
        )
        update(r.state)
        check(r.review)
        load(null)
      } else {
        const r = await post<Run>('placement/', body)
        load(r)
        check([])
        const i = r.questions.findIndex((_, i) => !r.answers[i])
        index(
          action === 'answer'
            ? Math.min(idx + 1, r.questions.length - 1)
            : Math.max(0, i),
        )
        if (!run)
          update({
            ...state,
            user: {
              ...u,
              placement: {
                result: result ?? null,
                pending: true,
                token: r.token,
              },
            },
          })
      }
    } catch (e) {
      const code = (e as Error).message
      if (code === 'conflict') load(null)
      fail(
        code === 'empty'
          ? 'Пока мало опубликованных заданий.'
          : code === 'conflict'
            ? 'Задания изменились. Начни заново.'
            : 'Не удалось сохранить ответ. Проверь соединение и повтори.',
      )
    } finally {
      wait(false)
    }
  }
  const q = run?.questions[idx]
  const field = (label: string, k: 'university' | 'major' | 'bio') => (
    <label>
      {label}
      <input
        value={a[k]}
        maxLength={k === 'bio' ? 240 : 120}
        onChange={(e) => patch({ [k]: e.target.value })}
      />
    </label>
  )
  const num = (
    label: string,
    k: 'minimum' | 'target' | 'last' | 'year',
    min: number,
    max: number,
  ) => (
    <label>
      {label}
      <input
        type="number"
        required={k !== 'last'}
        min={min}
        max={max}
        value={a[k] ?? ''}
        onChange={(e) =>
          patch({ [k]: e.target.value === '' ? null : Number(e.target.value) })
        }
      />
    </label>
  )
  const pick = (
    label: string,
    k: 'grade' | 'language' | 'favorite' | 'funding',
    options: Record<string, string>,
  ) => (
    <label>
      {label}
      <select value={a[k]} onChange={(e) => patch({ [k]: e.target.value })}>
        {Object.entries(options).map(([v, x]) => (
          <option key={v} value={v}>
            {x}
          </option>
        ))}
      </select>
    </label>
  )
  const alert = error && <p role="alert">{error}</p>

  const score = result?.rows.reduce((x, r) => x + r.correct, 0) ?? 0,
    total = (result?.rows.length || 0) * 2
  return (
    <>
      {(settings || ready) && (
        <section className="panel start-strip">
          <Compass size={23} />
          <div>
            <b>
              {result
                ? selectedTitle(state) + ' · ' + score + ' из ' + total
                : 'Мои предметы и цели'}
            </b>
            <small>
              {u.placement?.pending
                ? 'Диагностика приостановлена'
                : result
                  ? 'Самопроверка · ' +
                    new Date(result.at).toLocaleDateString('ru')
                  : ready
                    ? 'Короткая проверка по текущему предмету'
                    : 'Анкета по желанию'}
            </small>
          </div>
          <button
            className="btn"
            onClick={() => {
              set(initial(state))
              go(0)
              show('survey')
            }}
          >
            Анкета
          </button>
          {ready && (
            <button
              className="btn primary"
              disabled={!!state.active}
              onClick={() => show('diagnosis')}
            >
              {u.placement?.pending
                ? 'Продолжить'
                : result
                  ? 'Разбор'
                  : 'Проверить себя'}
            </button>
          )}
        </section>
      )}
      {mode === 'survey' && (
        <Sheet
          title={titles[step]}
          close={() => {
            if (!busy) {
              if (!Object.keys(u.intake || {}).length) void save(true)
              else close()
            }
          }}
        >
          <progress max={titles.length} value={step + 1} />
          <small>
            Шаг {step + 1} из {titles.length} · Ответы видны только тебе
          </small>
          <form
            key={step}
            className="fields"
            onSubmit={(e) => {
              e.preventDefault()
              if (step === 2 && a.minimum > a.target)
                return fail('Желаемый балл должен быть не ниже минимума.')
              if (step === 2) void save()
              else {
                fail('')
                go(step + 1)
              }
            }}
          >
            {step === 0 && (
              <>
                <b>{u.name}</b>
                <div className="start-cols">
                  {pick('Класс', 'grade', {
                    '9': '9',
                    '10': '10',
                    '11': '11',
                    '12': '12',
                    graduate: 'Выпускник',
                  })}
                  {pick('Язык обучения', 'language', {
                    ru: 'Русский',
                    kk: 'Казахский',
                  })}
                </div>
                {num('Год сдачи ЕНТ', 'year', 2026, 2050)}
                {field('О себе · необязательно', 'bio')}
                <small>
                  Ник, аватар и описание для друзей можно изменить в профиле.
                </small>
              </>
            )}
            {step === 1 && (
              <>
                {(Object.keys(tracks) as Track[])
                  .filter((k) => !u.track || k === u.track)
                  .map((k) => (
                    <button
                      type="button"
                      key={k}
                      className="btn"
                      aria-pressed={a.track === k}
                      onClick={() =>
                        patch({
                          track: k,
                          favorite: '',
                        })
                      }
                    >
                      {t.tracks[k].full}
                    </button>
                  ))}
                <small>
                  {u.track
                    ? 'Направление уже назначено.'
                    : 'Выбор сохраняется как пожелание. Доступ выдаёт владелец.'}{' '}
                  Обязательные предметы добавлены автоматически.
                </small>
                {pick('Любимый предмет', 'favorite', {
                  '': 'Пока не знаю',
                  ...Object.fromEntries(subjects.map((c) => [c, labels[c]])),
                })}
              </>
            )}
            {step === 2 && (
              <>
                <div className="start-cols">
                  {num('Мой минимум', 'minimum', 0, 140)}
                  {num('Хочу набрать', 'target', 21, 140)}
                </div>
                {num('Последний пробник · если был', 'last', 0, 140)}
                <label>
                  Дата ЕНТ · если известна
                  <input
                    type="date"
                    min={a.year + '-01-01'}
                    max={a.year + '-12-31'}
                    value={a.date || ''}
                    onChange={(e) => patch({ date: e.target.value || null })}
                  />
                </label>
                {field('Вуз', 'university')}
                {field('Специальность', 'major')}
                {pick('Финансирование', 'funding', {
                  unknown: 'Ещё решаю',
                  grant: 'Грант',
                  paid: 'Платное',
                })}
                {data && (
                  <small>
                    Цель и дата обновят план ЕНТ. При изменении цели свободные
                    баллы распределятся заново.
                  </small>
                )}
              </>
            )}

            {alert}
            <div className="start-actions">
              {step > 0 ? (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    fail('')
                    go(step - 1)
                  }}
                >
                  Назад
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void save(true)}
                >
                  Позже
                </button>
              )}
              <button className="btn primary" disabled={busy}>
                {step === 2 ? 'Сохранить' : 'Далее'}
              </button>
            </div>
          </form>
        </Sheet>
      )}
      {mode === 'diagnosis' && (
        <Sheet
          title="Самопроверка"
          close={() => {
            if (!busy) close()
          }}
        >
          <small>
            {selectedTitle(state)} · без таймера и влияния на уровень
          </small>
          {run && q ? (
            <div className="fields" key={idx}>
              <progress max={run.questions.length} value={idx + 1} />
              <small>
                {idx + 1} / {run.questions.length} · {q.title}
              </small>
              <Rich text={q.text} />
              {q.options.map((o) => (
                <button
                  type="button"
                  className="start-option"
                  key={o.id}
                  disabled={busy}
                  aria-pressed={run.answers[idx] === o.id}
                  onClick={() => void act('answer', o.id)}
                >
                  <b>{o.id}</b>
                  <Rich text={o.text} />
                </button>
              ))}
              <div className="start-actions">
                <button
                  className="btn"
                  disabled={!idx || busy}
                  onClick={() => index(idx - 1)}
                >
                  Назад
                </button>
                {idx + 1 === run.questions.length ? (
                  <button
                    className="btn primary"
                    disabled={
                      busy ||
                      Object.keys(run.answers).length !== run.questions.length
                    }
                    onClick={() => void act('finish')}
                  >
                    Завершить
                  </button>
                ) : (
                  <button
                    className="btn"
                    disabled={busy || !run.answers[idx]}
                    onClick={() => index(idx + 1)}
                  >
                    Далее
                  </button>
                )}
              </div>
              <small>
                Выбор сохраняется сразу. Можно закрыть окно и продолжить позже.
              </small>
            </div>
          ) : (
            <>
              {result && (
                <>
                  <div className="start-hero">
                    <div>
                      <b>
                        {score} из {total} ·{' '}
                        {score / total >= 0.8
                          ? 'Уверенный старт'
                          : score / total >= 0.5
                            ? 'Есть основа'
                            : 'Начни с основ'}
                      </b>
                      <p>
                        Только по проверенным темам. Это предварительная оценка.
                      </p>
                    </div>
                  </div>
                  <p>
                    {score === total
                      ? 'Все ответы верны. Закрепи результат в практике.'
                      : 'Темы и результаты'}
                  </p>
                  {result.rows.map((r) => (
                    <Link
                      className="start-row"
                      key={r.topic}
                      to={'/lesson/' + r.topic}
                    >
                      {title(r.topic)}{' '}
                      <b>
                        {r.correct}/{r.total} →
                      </b>
                    </Link>
                  ))}

                  {review.map((r, i) => (
                    <details key={i}>
                      <summary>Ошибка {i + 1}</summary>
                      <Rich text={r.text} />
                      <small>Твой ответ</small>
                      <Rich text={r.chosen} />
                      <small>Верный ответ</small>
                      <Rich text={r.correct} />
                      <Rich text={r.explanation} />
                    </details>
                  ))}
                </>
              )}
              <p>
                До 12 вопросов из квизов, по два на тему. После проверки увидишь
                ошибки и ссылки на уроки.
              </p>
              <div className="start-actions">
                {u.placement?.pending ? (
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() => void act('resume')}
                  >
                    Продолжить
                  </button>
                ) : (
                  <button className="btn" onClick={close}>
                    Позже
                  </button>
                )}
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => {
                    if (
                      !u.placement?.pending ||
                      confirm(
                        'Начать заново? Ответы текущей диагностики будут сброшены.',
                      )
                    )
                      void act('start')
                  }}
                >
                  {u.placement?.pending || result ? 'Начать заново' : 'Начать'}
                </button>
              </div>
            </>
          )}
          {alert}
        </Sheet>
      )}
    </>
  )
}
