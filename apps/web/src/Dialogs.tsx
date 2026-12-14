import {SocialProfile,AccountFace} from './Social'
import { SubjectIcon, spaceStatus } from './Subjects'
import { stale, maxScore, type SubjectChoice } from './api'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Choices, usePopup, useFormResize } from './motion'
import { Link } from 'react-router-dom'
import {
  BookOpen,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  GraduationCap,
  LogOut,
  Moon,
  Smartphone,
  Sun,
  Target,
  X,
} from 'lucide-react'
import { type PageProps, type State, type Track, post, selectedTitle } from './api'
import { t } from './ru'
import { dateKey, fmt, type Goal } from './logic'

export function Dialog({
  close,
  children,
  title,
}: {
  close: () => void
  children: ReactNode
  title: string
}) {
  const { props, dismiss } = usePopup(close)
  return (
    <dialog aria-label={title} {...props}>
      <div className="dialog-body">
        <div className="section-head">
          <h2>{title}</h2>
          <button type="button" aria-label={t.close} className="icon-btn bare" onClick={dismiss}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function GoalDialog({
  subject,
  maximum,
  close,
  goal,
  save,
}: {
  subject: string
  maximum: number
  close: () => void
  goal: Goal | null
  save: (g: Goal | null) => void
}) {
  const [points, change] = useState(Math.min(maximum, goal?.score ?? Math.round(maximum * 0.8)))
  return (
    <Dialog title={goal ? t.goalEdit : t.setGoal} close={close}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          save({ score: points, date: String(new FormData(e.currentTarget).get('date')) })
        }}
      >
        <div className="target-head">
          <div>
            <b>{t.goalScore(subject)}</b>
            <small>{t.targetHelp(maximum)}</small>
          </div>
          <strong key={points}>{points}</strong>
        </div>
        <input
          type="range"
          aria-label={t.goalScore(subject)}
          min="1"
          max={maximum}
          step="1"
          value={points}
          onChange={(e) => change(Number(e.target.value))}
        />
        <label>
          {t.goalDate}
          <input
            required
            type="date"
            name="date"
            defaultValue={goal?.date}
            min={dateKey(new Date())}
            max="2100-12-31"
          />
        </label>
        <p className="subtle">{t.goalHint}</p>
        <button className="btn primary">{t.save}</button>
        {goal && (
          <button type="button" className="text-link self-center" onClick={() => save(null)}>
            {t.goalClear}
          </button>
        )}
      </form>
    </Dialog>
  )
}

export function SubjectPicker({
  close,
  state,
  select,
}: {
  close: () => void
  state: State
  select: (next: State) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = state.user?.selectedSubject ?? state.user?.course?.subject
  const choices: SubjectChoice[] =
    state.user?.subjects ??
    state.user?.founderSubjects?.map((s) => ({ ...s, group: 'other' as const, status: 'open' as const })) ??
    []
  async function choose(subject: string) {
    if (busy) return
    if (subject === current) return close()
    setBusy(true)
    setError('')
    try {
      select(await post<State>('subject/', { subject, ownerId: state.user?.id }))
    } catch (e) {
      if (!stale(e)) setError(t.subjectUnavailable)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={t.subjectsLink} close={close}>
      <div className="space-picker">
        {(['profile', 'common', 'other'] as const).map((group) => {
          const rows = choices.filter((s) => s.group === group)
          if (!rows.length) return null
          return (
            <section key={group}>
              <h3>{t.spaceGroups[group]}</h3>
              {rows.map((s) => (
                <button
                  key={s.code}
                  aria-pressed={s.code === current}
                  disabled={busy}
                  onClick={() => void choose(s.code)}
                >
                  <SubjectIcon code={s.code} />
                  <span>
                    <strong>{s.title}</strong>
                    <small>{spaceStatus(s)}</small>
                  </span>
                  {s.code === current ? <Check size={19} /> : <ChevronRight size={16} />}
                </button>
              ))}
            </section>
          )
        })}
      </div>
      {error && <p role="alert">{error}</p>}
    </Dialog>
  )
}

export function Directions({ close, track, course }: { close: () => void; track: Track; course: boolean }) {
  const active = t.tracks[track]
  return (
    <Dialog title={t.myDir} close={close}>
      <div className="dir-selected">
        <GraduationCap />
        <div>
          <strong>{active.short}</strong>
          <small>{active.full}</small>
        </div>
        <Check />
      </div>
      {[active.subject, active.second].map((text, i) => (
        <div key={text} className="pair dir-row">
          {text}
          <span className="soon">
            {track === 'infomat' && i === 0 ? (course ? t.available : t.closed) : t.soon}
          </span>
        </div>
      ))}
    </Dialog>
  )
}

export function AuthDialog({
  registerFirst,
  close,
  update,
  toast,
}: {
  close: () => void
  registerFirst?:boolean
  update: PageProps['update']
  toast: PageProps['toast']
}) {
  const [method, mode] = useState<'register' | 'login' | 'beta'>(registerFirst?'register':'login'),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(''),
    [show, reveal] = useState(false)
  const register = method === 'register'
  const formRef = useFormResize(method, error)
  const beta = method === 'beta'
  function choose(next: typeof method) {
    mode(next)
    fail('')
    reveal(false)
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    fail('')
    setBusy(true)
    try {
      const account = await post<State>('auth/' + method + '/', fields)
      update(account)
      close()
      toast(t.welcome + ', ' + account.user?.name + '!')
    } catch (e) {
      if (stale(e)) return
      const code = (e as Error).message
      fail(
        code === 'offline'
          ? t.offline
          : code === 'forbidden' || code === 'rate_limit'
            ? t.authWait
            : beta
              ? t.betaError
              : code === 'weak'
                ? t.weak
                : code === 'exists'
                  ? t.exists
                  : register
                    ? t.authError
                    : t.invalidLogin,
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={register ? t.register : t.login} close={close}>
      {!register && (
        <Choices active={method} className="segmented auth-method">
          <button type="button" disabled={busy} aria-pressed={!beta} onClick={() => choose('login')}>
            {t.byEmail}
          </button>
          <button type="button" disabled={busy} aria-pressed={beta} onClick={() => choose('beta')}>
            {t.betaTab}
          </button>
        </Choices>
      )}
      <form className="fields auth-fields" onSubmit={submit} key={method} ref={formRef}>
        <p className="subtle">{beta ? t.betaHint : register ? t.regHint : t.loginHint}</p>
        {register && (
          <label>
            {t.yourName}
            <input
              required
              maxLength={60}
              name="name"
              autoComplete="given-name"
              placeholder={t.nameHint}
              pattern=".*\S.*"
            />
          </label>
        )}
        {!beta && (
          <label>
            {t.email}
            <input
              name="email"
              type="email"
              maxLength={150}
              autoComplete="username"
              required
              placeholder="name@example.com"
            />
          </label>
        )}
        <label>
          {beta ? t.betaCode : t.password}
          <span className="password">
            <input
              type={show ? 'text' : 'password'}
              name={beta ? 'code' : 'password'}
              minLength={register ? 8 : 1}
              maxLength={beta ? 96 : 128}
              autoComplete={beta ? 'off' : register ? 'new-password' : 'current-password'}
              spellCheck={false}
              autoCapitalize="none"
              placeholder={beta ? t.betaPlaceholder : register ? t.newPassword : '••••••••'}
              required
            />
            <button
              type="button"
              className="icon-btn bare"
              aria-label={beta ? (show ? t.hideID : t.showID) : show ? t.hide : t.show}
              onClick={() => reveal(!show)}
            >
              {show ? <EyeOff /> : <Eye />}
            </button>
          </span>
        </label>
        {register && <small>{t.ownerHint}</small>}
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <button className="btn primary" disabled={busy}>
          {busy ? t.busy : register ? t.signUp : t.signIn}
        </button>
        {!beta && (
          <div className="switch-auth">
            {register ? t.hasUser : t.createUser}{' '}
            <button
              className="text-link"
              type="button"
              disabled={busy}
              onClick={() => choose(register ? 'login' : 'register')}
            >
              {register ? t.signIn : t.register}
            </button>
          </div>
        )}
      </form>
    </Dialog>
  )
}

export type Preference = 'system' | 'light' | 'dark'
export function Profile(
  p: PageProps & {
    theme: Preference
    setTheme: (v: Preference, trigger: HTMLElement) => void
    motionOff: boolean
    setMotionOff: (v: boolean) => void
    goal: Goal | null
    editGoal: () => void
    logout: () => void
    install: () => void
    cache: boolean
    setCache: (v: boolean) => void
  },
) {
  const user = p.state.user
  const [editing, edit] = useState(false),
    [busy, setBusy] = useState(false)
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    try {
      p.update(await post<State>('profile/', { name: new FormData(e.currentTarget).get('name') }))
      edit(false)
      p.toast(t.savedProfile)
    } catch (e) {
      if (!stale(e)) p.toast(t.err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="page-flow">
      {user && <SocialProfile/>}
      <section className="panel inset">
        <div className="identity">
          <AccountFace fallback={(user?.name || t.guest).slice(0, 1).toUpperCase()}/>
          <div>
            <h2>{user?.name || t.guest}</h2>
            <small>
              {user?.founderSubjects ? t.founder : user?.beta ? t.beta : user?.email || t.loginHint}
            </small>
          </div>
          {user ? (
            <button className="btn" onClick={() => edit(!editing)}>
              {editing ? t.cancel : t.edit}
            </button>
          ) : (
            <button className="btn primary" onClick={p.login}>
              {t.signIn}
            </button>
          )}
        </div>
        {user && editing && (
          <form className="fields edit-name" onSubmit={save}>
            <label>
              {t.yourName}
              <input required name="name" maxLength={60} defaultValue={user.name} />
            </label>
            <button className="btn primary" disabled={busy}>
              {t.save}
            </button>
          </form>
        )}
      </section>
      <section className="panel inset settings">
        <h2>{t.prefs}</h2>
        {user && (
          <div className="pair track-pref">
            <GraduationCap />
            <span>{t.direction}</span>
            <strong>{user.track ? t.tracks[user.track].full : t.waiting}</strong>
          </div>
        )}
        <button className="pair" onClick={p.editGoal}>
          <Target />
          <span>{selectedTitle(p.state) || t.goal}</span>
          <strong>
            {p.goal
              ? p.goal.score + '/' + maxScore(p.state) + (p.goal.date?' · ' + fmt(new Date(p.goal.date + 'T12:00:00')):'')
              : t.notSet}
          </strong>
          <ChevronRight />
        </button>
        <div className="pair choice">
          <span>{t.theme}</span>
          <Choices active={p.theme}>
            {(['light', 'dark', 'system'] as const).map((theme) => (
              <button
                key={theme}
                onClick={(e) => p.setTheme(theme, e.currentTarget)}
                aria-pressed={p.theme === theme}
              >
                {theme === 'dark' ? <Moon size={15} /> : theme === 'light' ? <Sun size={15} /> : null}
                {t[theme]}
              </button>
            ))}
          </Choices>
        </div>
        <label className="pair switch">
          <span>
            {t.motionOff}
            <small>{t.motionHint}</small>
          </span>
          <input type="checkbox" checked={p.motionOff} onChange={(e) => p.setMotionOff(e.target.checked)} />
        </label>
        <div className="pair">
          {t.lang}
          <strong>{t.russian}</strong>
        </div>
        <button className="pair" onClick={p.install}>
          <Smartphone />
          <span>{t.install}</span>
          <ChevronRight />
        </button>
        <label className="pair switch">
          <span>
            {t.cacheOn}
            <small>{p.cache ? t.cacheHelp : t.cacheDesc}</small>
          </span>
          <input type="checkbox" checked={p.cache} onChange={(e) => p.setCache(e.target.checked)} />
        </label>
      </section>
      {user?.staff && (
        <a href="/admin/" className="panel inset row-link">
          <BookOpen />
          <div>
            <h2>{t.editor}</h2>
            <small>{t.editorDesc}</small>
          </div>
          <ChevronRight />
        </a>
      )}
      <section className="panel inset">
        <h2>{t.plan}</h2>
        <div className="pair">
          <b>{user?.founderSubjects ? t.founder : user?.beta ? t.beta : t.free}</b>
          {user && (
            <Link className="text-link" to="/learn">
              {selectedTitle(p.state) || t.subjects}
            </Link>
          )}
        </div>
        <div className="subtle">
          {user?.founderSubjects
            ? t.founderHint
            : !user
              ? t.signInTrack
              : !user.track
                ? t.inviteHint
                : user.course
                  ? t.freeHint
                  : p.state.user?.subjects?.find((s) => s.code === user.selectedSubject)?.status === 'soon'
                    ? t.comingCourse
                    : user.track === 'infomat'
                      ? t.closedHint
                      : t.preparingHint}
        </div>
      </section>
      {user && (
        <button className="btn align-start" onClick={p.logout}>
          <LogOut size={16} />
          {t.exit}
        </button>
      )}
    </div>
  )
}
