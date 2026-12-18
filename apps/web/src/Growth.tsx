import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Flame, Pin, Trophy, ChartNoAxesCombined, ArrowRight, LockKeyhole, ChevronDown } from 'lucide-react'
import type { State } from './api'
import { awards, collections, Emblem, rarities, unlocked, Shelf } from './Awards'
import { useShowcase } from './Social'
import { forecast, steps } from './coach'
import type { PlannerData } from './planner'
import './growth.css'

export function Achievements({ state }: { state: State }) {
  const [tab, set] = useState(-1)
  const [message, say] = useState('')
  const ctx = useShowcase()
  const g = state.user?.growth
  if (!g) return <p>Для коллекции обнови данные кабинета.</p>
  const earned = unlocked(g)
  const pins = ctx?.me?.pins ?? []
  async function pin(k: string) {
    const next = pins.includes(k) ? pins.filter((x) => x !== k) : [...pins, k]
    if (next.length > 3) return say('Сначала освободи одно из трёх мест.')
    const ok = await ctx?.call('showcase', { pins: next })
    say(ok ? 'Витрина обновлена' : 'Не удалось сохранить. Обнови страницу и проверь подключение.')
  }
  return (
    <div className="page-flow">
      <section className="xp-banner panel inset">
        <div>
          <span>Уровень активности · {1 + Math.floor(g.xp / 250)}</span>
          <h2>{g.xp} XP</h2>
          <progress max={250} value={g.xp % 250} />
          <small>До следующего уровня · {250 - (g.xp % 250)} XP</small>
        </div>
        <div>
          <b>
            <Flame size={19} /> Серия · {g.streak} дн.
          </b>
          <b>
            <Trophy size={19} /> Получено · {earned.length} из {Object.keys(awards).length}
          </b>
        </div>
      </section>
      <details className="panel inset xp-help">
        <summary>Откуда берутся XP и серия</summary>
        <p>
          За ответ на новое задание +2 XP ({g.tried} × 2), за первое верное решение ещё +3 XP ({g.solved} ×
          3). Варианты одного задания считаются один раз. Учитываем завершённые попытки.
        </p>
        <p>
          За карточку +1 XP в день ({g.cards} всего). Для серии достаточно ответить в завершённой попытке или
          оценить карточку. День считаем по времени Казахстана. Каждые 250 XP повышают уровень активности.
          Предметный уровень рассчитывается отдельно.
        </p>
      </details>
      <section className="panel inset xp-show">
        <h2>Витрина профиля · {pins.length}/3</h2>
        <p>Друзья увидят только закреплённые награды.</p>
        <Shelf pins={pins} />
        <small role="status">{message}</small>
      </section>
      <div className="xp-tabs">
        {['Все', ...collections].map((label, i) => (
          <button key={i} aria-pressed={tab === i - 1} onClick={() => set(i - 1)}>
            {label}
          </button>
        ))}
      </div>
      <div className="xp-list">
        {Object.entries(awards).map(([k, [title, desc, tier, group]]) => {
          if (tab !== -1 && group !== tab) return null
          const [n, total] = g.badges[k] ?? [0, 1]
          const got = earned.includes(k)
          return (
            <article className={'panel xp-item tier-' + tier + (got ? ' gained' : '')} key={k}>
              <Emblem code={k} />
              <small>{rarities[tier]}</small>
              <h3>{title}</h3>
              <p>{desc}</p>
              {got ? (
                <button
                  className="btn"
                  aria-pressed={pins.includes(k)}
                  disabled={!ctx?.me || ctx.failed || ctx.busy}
                  onClick={() => void pin(k)}
                >
                  <Pin size={15} />
                  {pins.includes(k) ? 'Снять' : 'Закрепить'}
                </button>
              ) : (
                <>
                  <span>
                    <LockKeyhole size={14} /> {n} / {total}
                  </span>
                  <progress max={total} value={n} />
                </>
              )}
            </article>
          )
        })}
      </div>
    </div>
  )
}
export function Forecast({ data }: { data: PlannerData }) {
  const rows = data.rows.map(forecast)
  const ready = rows.filter(Boolean).length
  const total = rows.reduce((s, r) => s + (r?.center ?? 0), 0)
  const lower = rows.reduce((n, r) => n + (r?.low ?? 0), 0)
  const upper = rows.reduce((n, r) => n + (r?.high ?? 0), 0)
  const gap = data.plan ? data.plan.target - total : 0
  return (
    <details className="panel inset xp-help forecast">
      <summary>
        <span className="plan-tool-icon"><ChartNoAxesCombined size={21} /></span>
        <span>Прогноз ЕНТ<small>{ready === 5 ? total + ' / 140' : 'Предметы · ' + ready + ' из 5'}</small></span>
        <ChevronDown size={18} />
      </summary>
      {ready === 5 ? (
        <p>
          Сумма ориентиров · {total}. Сумма минимумов и максимумов прошлых попыток · {lower}–{upper}.{' '}
          {data.plan &&
            (gap > 0
              ? 'До сохранённой цели ещё ' + gap + ' по общей шкале.'
              : 'Ориентир достигает сохранённой цели.')}
        </p>
      ) : (
        <p>Общий прогноз появится, когда по каждому предмету будет хотя бы три самостоятельных пробника.</p>
      )}
      {data.rows.map((r, i) => {
        const f = rows[i],
          goal = data.plan?.scores[i]
        return (
          <div className="projection" key={r.code}>
            <strong>{r.title}</strong>
            <b>{f ? f.center + ' / ' + r.max : r.samples.length + ' / 3 пробников'}</b>
            {f && (
              <small>
                Разброс · {f.low}–{f.high}. От первой к последней · {r.samples[f.count - 1]} → {r.samples[0]}{' '}
                {goal !== undefined && goal > f.center ? ' · до цели +' + (goal - f.center) : ''}
              </small>
            )}
          </div>
        )
      })}
      <p>
        Берём до пяти полных пробников за 90 дней с новыми заданиями без подсказок. Самый свежий весит больше
        всего, самый старый получает вес 1. Разброс показывает прошлые результаты. Ручные оценки и
        тренировочные тесты в прогноз не входят.
      </p>
    </details>
  )
}
export function Coach({ state, compact = false }: { state: State; compact?: boolean }) {
  const list = steps(state)
  if (!state.user?.course || !state.topics.length) return null
  const row = state.user.planner?.rows.find((r) => r.code === state.user?.course?.subject)
  const f = row && forecast(row)
  const timed = state.history
    .filter(
      (h) =>
        h.mode === 'exam' &&
        h.items.length === 40 &&
        h.seconds > 0 &&
        Date.parse(h.finishedAt) >= Date.now() - 90 * 86400000,
    )
    .sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt))[0]
  const skipped = timed?.items.filter((q) => !q.answer.some(Boolean)).length
  return (
    <section className="panel inset coach">
      <h2>{compact ? 'Следующий шаг' : 'План повторения'}</h2>
      {!compact && (
        <p>
          За 90 дней · до 20 разных заданий по теме. Приоритет у тем с результатом ниже 80% при пяти и более
          самостоятельных ответах.
        </p>
      )}
      {list.slice(0, compact ? 1 : 3).map((v, i) => (
        <div key={v.to}>
          <span>
            <b>
              {i + 1}. {v.title}
            </b>
            <small>{v.why}</small>
          </span>
          {v.review && <Link to={'/results/' + v.review}>Ошибки</Link>}
          <Link to={v.to}>{v.action} →</Link>
        </div>
      ))}
      {!list.length && <p>Сейчас нет срочных повторений. Вернись, когда подойдут карточки.</p>}
      {!compact && timed && (
        <p>
          Последний пробник · {Math.round(timed.seconds / 40)} с на задание, пропущено {skipped}.
          {skipped && timed.seconds >= 4500
            ? ' Попробуй сначала пройти знакомые задания и оставить время на пропуски.'
            : ''}
        </p>
      )}
      {row && (
        <Link className="coach-link" to="/plan">
          Прогноз ·{' '}
          {f
            ? f.center + ' из ' + row.max + ' · разброс ' + f.low + '–' + f.high
            : row.samples.length + ' из 3 пробников'}{' '}
          <ArrowRight size={16} />
        </Link>
      )}
    </section>
  )
}
