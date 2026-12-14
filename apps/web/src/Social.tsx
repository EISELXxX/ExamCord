import {Shelf} from './Awards'
import { Pixel, scenes } from './Pixel'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  UsersRound,
  X,
  UserRoundPlus,
  Copy,
  Check,
  ChevronRight,
  ChevronLeft,
  ImagePlus,
  Pencil,
  ShieldCheck,
  Sparkles,
  Rocket,
  Heart,
  Orbit,
  Star,
  PanelRightClose,
} from 'lucide-react'
import { post, stale } from './api'
import './social.css'

const modes = {
  online: 'В сети',
  away: 'Отошёл',
  busy: 'Не беспокоить',
  invisible: 'Невидимый',
  offline: 'Не в сети',
}
const activities = {
  lesson: 'Читает конспект',
  cards: 'Повторяет карточки',
  test: 'Решает задания',
  exam: 'Сдаёт пробный ЕНТ',
  books: 'Читает учебник',
}
type Person = {
  pins?:string[]
  key: string
  handle: string
  name: string
  avatar: string
  banner: string
  scene: number
  frame: number
  color: number
  theme: number
  badge: number
  note: string
  bio: string
  status: keyof typeof modes
  activity: keyof typeof activities | ''
  minutes?: number
  revision: number
  relation: 'self' | 'incoming' | 'outgoing' | 'friend' | 'blocked'
  stats?: { completed: number; streak: number }
}
type Me = Person & {
  mode: keyof typeof modes
  shareActivity: boolean
  shareStats: boolean
  allowRequests: boolean
}
type SocialData = { me: Me; people: Person[] }
const colors = ['var(--text)', 'var(--accent)', 'var(--green)', 'var(--danger)', 'var(--yellow)']
const badges = [null, Rocket, Heart, Orbit, Star]
const themes = ['Орбита', 'Лагуна', 'Сакура', 'Закат', 'Полночь']
const errors: Record<string, string> = {
  handle: 'Ник начинается с латинской буквы. Используй 3–24 буквы, цифры или _.',
  taken: 'Ник уже занят.',
  picture: 'Не удалось прочитать изображение.',
  conflict: 'Профиль изменился. Закрой редактор и открой снова.',
  relation: 'Проверь список заявок. Связь уже изменилась.',
  unavailable: 'Ник не найден или запрос недоступен.',
  rate_limit: 'Слишком много попыток. Подожди минуту.',
  invalid: 'Проверь данные профиля.',
}

export function activityFor(path: string) {
  if (path.startsWith('/play/exam')) return 'exam'
  if (path.startsWith('/play/')) return 'test'
  if (path.startsWith('/lesson/')) return 'lesson'
  if (path.startsWith('/cards')) return 'cards'
  if (path.startsWith('/books/')) return 'books'
  return ''
}

function status(p: Person) {
  if (p.status === 'offline' && p.minutes !== undefined)
    return (
      'В сети ' +
      (p.minutes < 60
        ? p.minutes + ' мин'
        : p.minutes < 1440
          ? Math.floor(p.minutes / 60) + ' ч'
          : Math.floor(p.minutes / 1440) + ' дн.') +
      ' назад'
    )
  return p.status === 'online' && p.activity ? activities[p.activity] : modes[p.status]
}

function Face({ p }: { p: Person }) {
  return (
    <span className={'soc-face frame-' + p.frame + ' art-' + p.theme}>
      {p.avatar ? <img alt="" src={p.avatar} /> : (p.name || p.handle).slice(0, 1).toUpperCase()}
      <i className={'dot-' + p.status} title={modes[p.status]} />
    </span>
  )
}
function Card({ p }: { p: Person }) {
  const Badge = badges[p.badge]
  return (
    <div className={'soc-card art-' + p.theme}>
      <div className="soc-cover">
        {p.scene ? <Pixel scene={p.scene} /> : p.banner && <img src={p.banner} alt="" />}
      </div>
      <Face p={p} />
      <h2 style={{ color: colors[p.color] }}>
        {p.name || p.handle} {Badge && <Badge size={19} />}
      </h2>
      <small>
        @{p.handle} · {status(p)}
      </small>
      <Shelf pins={p.pins}/>
      {p.note && (
        <strong>
          <Sparkles size={15} />
          {p.note}
        </strong>
      )}
      {p.bio && <p>{p.bio}</p>}
      {p.stats && (
        <div className="soc-stats">
          <span>
            <b>{p.stats.completed}</b>Завершено попыток
          </span>
          <span>
            <b>{p.stats.streak}</b>Дней подряд
          </span>
        </div>
      )}
    </div>
  )
}

type Command = (action: string, fields?: Record<string, unknown>) => Promise<boolean>
const Social = createContext<{
  me?: Me
  open: (edit?: boolean) => void
  toggle: () => void
  count: number
  expanded: boolean
  busy:boolean
  call:Command
  failed: boolean
} | null>(null)
export const useShowcase=()=>useContext(Social)
export function AccountFace({ fallback }: { fallback: ReactNode }) {
  const p = useContext(Social)?.me
  return p ? <Face p={p} /> : <span className="avatar">{fallback}</span>
}
export function SocialProfile() {
  const ctx = useContext(Social)
  if (!ctx) return null
  if (!ctx.me)
    return (
      <p className="subtle">
        {ctx.failed ? 'Для профиля друзей нужно подключение к серверу.' : 'Загружаем профиль…'}
      </p>
    )
  return (
    <section className="panel soc-own">
      <Card p={ctx.me} />
      <div className="soc-actions">
        <button className="btn primary" onClick={() => ctx.open(true)}>
          <Pencil size={16} />
          Оформить профиль
        </button>
        <button className="btn" onClick={() => ctx.open()}>
          <UsersRound size={17} />
          Друзья
        </button>
      </div>
    </section>
  )
}
export function FriendsButton() {
  const ctx = useContext(Social)
  return ctx ? (
    <button
      className="icon-btn soc-toggle"
      title="Друзья"
      aria-label={'Друзья' + (ctx.count ? ' · заявки ' + ctx.count : '')}
      aria-expanded={ctx.expanded}
      onClick={ctx.toggle}
    >
      <UsersRound size={20} />
      {ctx.count > 0 && <b>{ctx.count}</b>}
    </button>
  ) : null
}

function Modal({
  children,
  close,
  title,
  drawer,
}: {
  children: ReactNode
  close: () => void
  title: string
  drawer?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={'soc-modal' + (drawer ? ' soc-drawer' : '')}
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Закрыть" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
function Member({ p, click }: { p: Person; click: () => void }) {
  const Badge = badges[p.badge]
  return (
    <button
      className={'soc-person member art-' + p.theme + (p.status === 'offline' ? ' sleeping' : '')}
      onClick={click}
    >
      <span className="member-art">
        {p.scene ? <Pixel scene={p.scene} /> : p.banner ? <img src={p.banner} alt="" /> : null}
      </span>
      <Face p={p} />
      <span className="member-name">
        <b style={{ color: colors[p.color] }}>
          <span>{p.name || p.handle}</span>
          {Badge && <Badge size={13} />}
        </b>
        <small>{p.status === 'online' && !p.activity && p.note ? p.note : status(p)}</small>
      </span>
    </button>
  )
}
function People({ people, choose }: { people: Person[]; choose: (p: Person) => void }) {
  const friends = people.filter((p) => p.relation === 'friend')
  return (
    <>
      {['В сети', 'Не в сети'].map((title, i) => {
        const group = friends
          .filter((p) => (p.status === 'offline') === !!i)
          .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
        return group.length ? (
          <section key={title}>
            <h3>
              {title} · {group.length}
            </h3>
            {group.map((p) => (
              <Member key={p.key} p={p} click={() => choose(p)} />
            ))}
          </section>
        ) : null
      })}
      {!friends.length && (
        <div className="soc-empty">
          <Orbit size={36} />
          <b>Учитесь вместе</b>
          <p>Добавь друга по нику, чтобы видеть, кто сейчас в сети.</p>
        </div>
      )}
    </>
  )
}
function Contacts({
  data,
  call,
  busy,
  choose,
}: {
  data: SocialData
  call: Command
  busy: boolean
  choose: (p: Person) => void
}) {
  const { me, people } = data
  const [value, change] = useState('')
  const [copied, copy] = useState(false)
  const [sent, setSent] = useState(false)
  return (
    <>
      <button className="soc-person" onClick={() => choose(me)}>
        <Face p={me} />
        <span>
          <b>{me.name}</b>
          <small>Оформление и приватность</small>
        </span>
        <ChevronRight size={17} />
      </button>
      <select
        aria-label="Мой статус"
        value={me.mode}
        disabled={busy}
        onChange={(e) => void call('mode', { mode: e.target.value })}
      >
        {Object.entries(modes)
          .filter(([v]) => v !== 'offline')
          .map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
      </select>
      <h3>Мой ник</h3>
      <button
        className="soc-copy"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText('@' + me.handle)
            copy(true)
          } catch {
            window.prompt('Скопируй ник', '@' + me.handle)
          }
        }}
      >
        @{me.handle}
        {copied ? <Check size={16} /> : <Copy size={16} />}
      </button>
      <p>Делись ником. Бета-ID для входа держи в секрете.</p>
      <form
        className="soc-add"
        onSubmit={async (e) => {
          e.preventDefault()
          if (await call('invite', { handle: value })) {
            change('')
            setSent(true)
          }
        }}
      >
        <input
          aria-label="Ник друга"
          required
          maxLength={25}
          placeholder="@ник друга"
          value={value}
          onChange={(e) => {
            change(e.target.value)
            setSent(false)
          }}
        />
        <button className="btn primary" aria-label="Отправить заявку" disabled={busy}>
          <UserRoundPlus size={18} />
        </button>
      </form>
      {sent && <small role="status">Заявка отправлена</small>}
      {(['incoming', 'outgoing', 'blocked'] as const).map((rel, i) => {
        const list = people.filter((p) => p.relation === rel)
        return list.length ? (
          <section key={rel}>
            <h3>
              {['Входящие', 'Отправленные', 'Заблокированы'][i]} · {list.length}
            </h3>
            {list.map((p) => (
              <div className="soc-request" key={p.key}>
                <b>@{p.handle}</b>
                {rel === 'incoming' && (
                  <button disabled={busy} onClick={() => void call('accept', { key: p.key })}>
                    Принять
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() => void call(i === 2 ? 'unblock' : 'cancel', { key: p.key })}
                >
                  {['Отклонить', 'Отменить', 'Разблокировать'][i]}
                </button>
                {rel === 'incoming' && (
                  <button disabled={busy} onClick={() => void call('block', { key: p.key })}>
                    Блокировать
                  </button>
                )}
              </div>
            ))}
          </section>
        ) : null
      })}
      <People people={people} choose={choose} />
    </>
  )
}

async function crop(file: File, banner: boolean) {
  if (file.size > 12 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error()
  const img = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = banner ? 960 : 240
    canvas.height = banner ? 320 : 240
    const s = Math.max(canvas.width / img.width, canvas.height / img.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#eeeaff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(
      img,
      (canvas.width - img.width * s) / 2,
      (canvas.height - img.height * s) / 2,
      img.width * s,
      img.height * s,
    )
    return canvas.toDataURL('image/jpeg', 0.92)
  } finally {
    img.close()
  }
}
function Editor({ me, call, busy, done }: { me: Me; call: Command; busy: boolean; done: () => void }) {
  const [p, set] = useState(me)
  const [loading, load] = useState(false)
  const [bad, error] = useState(false)
  return (
    <form
      className="soc-editor"
      onSubmit={async (e) => {
        e.preventDefault()
        const { avatar, banner, ...rest } = p
        if (
          await call('edit', {
            ...rest,
            ...(avatar !== me.avatar ? { avatar } : {}),
            ...(banner !== me.banner ? { banner } : {}),
          })
        )
          done()
      }}
    >
      <Card p={p} />
      <div className="pixel-picker">
        <button type="button" aria-pressed={!p.scene} onClick={() => set({ ...p, scene: 0 })}>
          {p.banner ? 'Мой баннер' : 'Фон темы'}
        </button>
        <b>Пиксельные баннеры</b>
        <div>
          {scenes.slice(1).map((name, i) => (
            <button
              type="button"
              key={name}
              aria-pressed={p.scene === i + 1}
              onClick={() => set({ ...p, scene: i + 1 })}
            >
              <Pixel scene={i + 1} still={p.scene !== i + 1} />
              <span>{name}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="soc-images">
        {(['avatar', 'banner'] as const).map((key, i) => (
          <div key={key}>
            <label className="btn">
              <ImagePlus size={17} />
              {i ? 'Баннер' : 'Аватар'}
              <input
                type="file"
                disabled={loading || busy}
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  e.target.value = ''
                  load(true)
                  error(false)
                  try {
                    const src = await crop(f, !!i)
                    set((old) => ({ ...old, ...(i ? { scene: 0 } : {}), [key]: src }))
                  } catch {
                    error(true)
                  } finally {
                    load(false)
                  }
                }}
              />
            </label>
            {p[key] && (
              <button type="button" onClick={() => set({ ...p, [key]: '' })}>
                Убрать
              </button>
            )}
          </div>
        ))}
      </div>
      <small>{bad ? 'Ошибка изображения. ' : ''}JPG, PNG или WebP до 12 МБ. Обрезка по центру.</small>
      <label>
        Уникальный ник
        <input
          required
          maxLength={24}
          pattern="[A-Za-z][A-Za-z0-9_]{2,23}"
          value={p.handle}
          onChange={(e) => set({ ...p, handle: e.target.value.toLowerCase() })}
        />
      </label>
      <small>3–24 символа · латиница, цифры и _. Друзья видят имя из настроек аккаунта.</small>
      <label>
        Статус
        <input
          maxLength={64}
          placeholder="Сегодня учу Python"
          value={p.note}
          onChange={(e) => set({ ...p, note: e.target.value })}
        />
      </label>
      <label>
        О себе
        <textarea
          rows={3}
          maxLength={240}
          value={p.bio}
          onChange={(e) => set({ ...p, bio: e.target.value })}
        />
      </label>
      <div className="soc-grid">
        {(['theme', 'color', 'frame', 'badge'] as const).map((k, i) => (
          <label key={k}>
            {['Тема', 'Цвет имени', 'Рамка', 'Значок'][i]}
            <select value={p[k]} onChange={(e) => set({ ...p, [k]: +e.target.value })}>
              {[
                themes,
                ['Обычный', 'Ирис', 'Мята', 'Вишня', 'Янтарь'],
                ['Без рамки', 'Сияние', 'Двойная', 'Пунктир'],
                ['Без значка', 'Ракета', 'Сердце', 'Орбита', 'Звезда'],
              ][i].map((v, j) => (
                <option key={v} value={j}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <h3>
        <ShieldCheck size={17} /> Приватность
      </h3>
      {(['allowRequests', 'shareActivity', 'shareStats'] as const).map((k, i) => (
        <label className="soc-check" key={k}>
          <input type="checkbox" checked={p[k]} onChange={(e) => set({ ...p, [k]: e.target.checked })} />
          {
            [
              'Принимать заявки по нику',
              'Показывать друзьям, чем я занят',
              'Показывать серию дней и число попыток',
            ][i]
          }
        </label>
      ))}
      <small>
        Только друзья видят профиль и присутствие. Невидимый режим скрывает присутствие и текущую активность.
        Баллы и ответы всегда личные.
      </small>
      <div className="soc-actions">
        <button type="button" className="btn" onClick={done}>
          Отмена
        </button>
        <button className="btn primary" disabled={loading || busy}>
          Сохранить профиль
        </button>
      </div>
    </form>
  )
}

export function SocialShell({
  children,
  id,
  path,
  connected,
  exam,
  name,
}: {
  children: ReactNode
  id?: number
  path: string
  connected: boolean
  exam: boolean
  name?: string
}) {
  const [data, update] = useState<SocialData>()
  const [view, show] = useState('')
  const [busy, B] = useState(false),
    [failed, F] = useState(false),
    [error, E] = useState('')
  const [confirm, ask] = useState('')
  const media = useRef(typeof window === 'undefined' ? null : window.matchMedia('(min-width: 1320px)'))
  const [wide, W] = useState(!!media.current?.matches)
  const pref = 'orbit:rail:' + id
  const [rail, R] = useState(() => {
    try {
      return localStorage.getItem(pref) !== '0'
    } catch {
      return true
    }
  })
  const memory = useRef<Record<string, Person>>({})
  const seq = useRef(0),
    writing = useRef(false)
  const visible = id && connected
  const active = activityFor(path)
  const hide = exam || active === 'exam'
  const expanded = wide && rail && !hide && !!visible
  function switchRail() {
    R(!rail)
    try {
      localStorage.setItem(pref, rail ? '0' : '1')
    } catch {
      /* preference is optional */
    }
  }
  function go(next = '') {
    ask('')
    E('')
    show(next)
  }
  const call: Command = async (action, fields = {}) => {
    if (!visible || writing.current) return false
    const edit = action !== 'pulse'
    if (edit) {
      writing.current = true
      B(true)
      E('')
    }
    const n = ++seq.current
    const known = Object.fromEntries(Object.values(memory.current).map((p) => [p.key, p.revision]))
    try {
      const result = await post<SocialData>('social/', {
        ...fields,
        action,
        ownerId: id,
        known,
        view: view || (path === '/profile' ? 'self' : ''),
        activity: active,
      })
      if (n !== seq.current || !result.me) return false
      const next: Record<string, Person> = {}
      for (const p of [result.me, ...result.people]) {
        if (p.relation !== 'friend' && p.relation !== 'self') continue
        const prev = memory.current[p.key]
        if (prev?.revision === p.revision) {
          p.avatar ??= prev.avatar
          p.banner ??= prev.banner
        }
        next[p.key] = p
      }
      memory.current = next
      update(result)
      F(false)
      return true
    } catch (e) {
      if (!stale(e) && n === seq.current) {
        if (edit) E(errors[(e as Error).message] || 'Не удалось сохранить. Попробуй ещё раз.')
        else F(true)
      }
      return false
    } finally {
      if (edit) {
        writing.current = false
        B(false)
      }
    }
  }
  const run = useRef(call)
  run.current = call
  useEffect(() => {
    const mq = media.current
    function resize() {
      W(!!mq?.matches)
    }
    mq?.addEventListener('change', resize)
    return () => mq?.removeEventListener('change', resize)
  }, [])
  useEffect(() => {
    if (!visible) {
      seq.current++
      update(undefined)
      memory.current = {}
      go()
      return
    }
    function pulse() {
      if (!document.hidden) void run.current('pulse')
    }
    pulse()
    const timer = setInterval(pulse, 35000)
    document.addEventListener('visibilitychange', pulse)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', pulse)
    }
  }, [visible, active, view, path === '/profile', name])
  useEffect(() => {
    if (hide) go()
  }, [hide])
  const count = data?.people.filter((p) => p.relation === 'incoming').length || 0
  function choose(p: Person) {
    go(p.relation === 'self' ? 'edit' : p.key)
  }
  const person = data?.people.find((p) => p.key === view && p.relation === 'friend')
  const title = view === 'edit' ? 'Мой профиль' : view === 'list' ? 'Друзья' : 'Профиль друга'
  return (
    <Social.Provider
      value={
        id && !hide
          ? {
              me: data?.me, busy, call,
              open: (edit) => go(edit ? 'edit' : 'list'),
              count,
              expanded: expanded || !!view,
              failed: failed || !connected,
              toggle: () => (wide && connected ? switchRail() : go('list')),
            }
          : null
      }
    >
      {children}
      {expanded && (
        <aside className="soc-rail" aria-label="Панель друзей">
          <header>
            <button onClick={() => go('list')}>
              <UsersRound size={19} />
              Друзья
            </button>
            <button className="icon-btn" aria-label="Свернуть друзей" onClick={switchRail}>
              <PanelRightClose size={18} />
            </button>
          </header>
          <button className="btn soc-manage" onClick={() => go('list')}>
            <UserRoundPlus size={17} />
            {count ? 'Заявки · ' + count : 'Добавить друга'}
          </button>
          {failed ? (
            <p>Нет связи с сервером</p>
          ) : (
            data && (
              <>
                <section className="member-self">
                  <h3>Мой профиль</h3>
                  <Member p={data.me} click={() => go('edit')} />
                </section>
                <People people={data.people} choose={choose} />
                <button className="soc-person soc-me" onClick={() => go('list')}>
                  <Face p={data.me} />
                  <span>
                    <b>Изменить статус</b>
                    <small>{modes[data.me.mode]}</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              </>
            )
          )}
        </aside>
      )}
      {view && !hide && (
        <Modal key={view} drawer={view === 'list'} title={title} close={() => go()}>
          {error && (
            <p className="soc-error" role="alert">
              {error}
            </p>
          )}
          {(failed && view !== 'edit') || !connected ? (
            <p>Нет связи с сервером. Статусы временно недоступны.</p>
          ) : !data ? (
            <p>Загружаем…</p>
          ) : view === 'edit' ? (
            <Editor me={data.me} busy={busy} call={call} done={() => go()} />
          ) : view === 'list' ? (
            <Contacts data={data} busy={busy} call={call} choose={choose} />
          ) : (
            <>
              <button className="soc-back" onClick={() => go('list')}>
                <ChevronLeft size={15} />К друзьям
              </button>
              {person ? (
                <>
                  <Card p={person} />
                  {confirm && (
                    <p>
                      {confirm === 'block'
                        ? 'Друг исчезнет из списка и не сможет отправлять заявки.'
                        : 'Удалить из друзей? Чтобы вернуть друга, понадобится новая заявка.'}
                    </p>
                  )}
                  <div className="soc-actions">
                    {confirm ? (
                      <>
                        <button className="btn" onClick={() => ask('')}>
                          Отмена
                        </button>
                        <button
                          className="btn"
                          disabled={busy}
                          onClick={async () => {
                            if (await call(confirm, { key: view })) go('list')
                          }}
                        >
                          Подтвердить
                        </button>
                      </>
                    ) : (
                      <>
                        <button className="btn" onClick={() => ask('remove')}>
                          Удалить из друзей
                        </button>
                        <button className="btn" onClick={() => ask('block')}>
                          Блокировать
                        </button>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <p>Профиль недоступен</p>
              )}
            </>
          )}
        </Modal>
      )}
    </Social.Provider>
  )
}
