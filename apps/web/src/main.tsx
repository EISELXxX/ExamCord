import '@fontsource-variable/manrope'
import './style.css'
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { registerSW } from 'virtual:pwa-register'
import {
  BookOpen,
  Bookmark,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  CloudOff,
  Download,
  GraduationCap,
  House,
  Layers,
  Menu,
  Moon,
  Orbit,
  Settings,
  Sun,
  Timer,
  UserRound,
  X,
  Compass,
  ShieldCheck,
  CalendarDays,
} from 'lucide-react'
import { blank, getState, post, scopedState, selectedTitle, type State } from './api'
import { appKey, dateKey, fmt, readLocal, storeLocal, type Goal } from './logic'
import { t } from './ru'
import { Home, Catalog, Stats, Exam, Empty, TrackPending } from './Pages'
import {
  AuthDialog,
  GoalDialog,
  Profile,
  Directions,
  SubjectPicker,
  Dialog,
  type Preference,
} from './Dialogs'
import { LessonPage, PlayPage, CardsPage, ResultPage, ReviewSync } from './Learning'
import { revealTheme, useRail } from './motion'
import './motion.css'

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
type Modal = 'auth' | 'goal' | 'directions' | 'install' | null
const menu = [
  ['/', t.home, House],
  ['/learn', t.learn, BookOpen],
  ['/cards', t.reviews, Layers],
  ['/exam', t.exam, Timer],
  ['/stats', t.stats, ChartNoAxesColumn],
  ['/saved', t.saved, Bookmark],
  ['/results', t.results, ClipboardList],
  ['/profile', t.settings, Settings],
] as const
const softTheme = window.matchMedia('(prefers-color-scheme:dark)')
const offlineKey = 'orbit:offline'
const scopeKey = 'orbit:account-scope'
const accountScope = (s: State) =>
  s.user ? [s.user.id, s.user.track, s.user.course?.subject || 'closed'].join(':') : 'guest'
const cacheFlag = 'orbit-cache'
const lastTheme = (localStorage.getItem('orbit-theme') || 'system') as Preference
const cached = () => readLocal<{ expires: number; state: State } | null>(offlineKey, null)

function saveOffline(data: State) {
  if (!data.user?.course || !readLocal(cacheFlag, false)) {
    localStorage.removeItem(offlineKey)
    return
  }
  const snapshot = {
    ...blank,
    topics: data.topics,
    read: data.read,
    reviewed: data.reviewed,
    due: data.due,
    saved: data.saved,
    user: data.user ? { ...data.user, staff: false, email: '' } : null,
  }
  const expires = Date.now() + 7 * 86400000
  const until = data.user.course.expiresAt
  storeLocal(offlineKey, { expires: until ? Math.min(expires, Date.parse(until)) : expires, state: snapshot })
}

function App() {
  const { pathname } = useLocation(),
    navigate = useNavigate()
  const [state, setState] = useState<State>(blank),
    snapshot = useRef<State>(blank)
  const [loading, wait] = useState(true),
    [connection, connected] = useState(true)
  const [theme, chooseTheme] = useState<Preference>(lastTheme),
    [systemDark, setSystem] = useState(softTheme.matches)
  const [motionOff, setMotionOff] = useState(() => readLocal('orbit-motion-off', false))
  const sidebar = useRail<HTMLElement>(pathname)
  const bottom = useRail<HTMLElement>(pathname)
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  function setTheme(next: Preference, trigger: HTMLElement) {
    const nextDark = next === 'dark' || (next === 'system' && systemDark)
    if (nextDark === dark) return chooseTheme(next)
    revealTheme(trigger, () => chooseTheme(next))
  }
  const [modal, open] = useState<Modal>(null),
    close = () => open(null)
  const [side, showSide] = useState(false),
    [message, say] = useState(''),
    timer = useRef(0)
  const [pendingInstall, prompt] = useState<InstallEvent | null>(null)
  const [installed, installedNow] = useState(matchMedia('(display-mode: standalone)').matches)
  const [newVersion, upgrade] = useState(false)
  const [goal, setGoal] = useState<Goal | null>(null)
  const [cache, setCache] = useState(() => readLocal(cacheFlag, false))
  const tick = useRef(0)
  const toast = useCallback((s: string) => {
    clearTimeout(timer.current)
    say(s)
    timer.current = window.setTimeout(() => say(''), 3400)
  }, [])
  const update = useCallback((incoming: State) => {
    const s = scopedState(incoming)
    ++tick.current
    const old = snapshot.current
    if (
      old.user?.course &&
      s.user?.course &&
      s.user.course.subject === old.user.course.subject &&
      s.user?.id === old.user.id &&
      (old.read.length < s.read.length ||
        s.reviewed.length > old.reviewed.length ||
        s.due.length < old.due.length)
    ) {
      const key = appKey(s) + 'activity'
      storeLocal(key, [...new Set([...readLocal<string[]>(key, []), dateKey(new Date())])].slice(-365))
    }
    if (!old.user && s.user && !s.user.beta) {
      const guest = readLocal<Goal | null>('orbit:guest:goal', null)
      if (guest && localStorage.getItem(appKey(s) + 'goal') === null) {
        storeLocal(appKey(s) + 'goal', guest)
        localStorage.removeItem('orbit:guest:goal')
      }
    }
    if (accountScope(s) !== accountScope(old)) {
      localStorage.removeItem(offlineKey)
      open(null)
      setGoal(readLocal<Goal | null>(appKey(s) + 'goal', null))
    }
    storeLocal(scopeKey, accountScope(s))
    snapshot.current = s
    setState(s)
    connected(true)
    saveOffline(s)
  }, [])
  const refresh = useCallback(async () => {
    const revision = ++tick.current
    try {
      const s = await getState()
      if (revision === tick.current) update(s)
    } catch {
      if (revision !== tick.current) return
      connected(false)
      const c = cached()
      if (
        !snapshot.current.user &&
        c &&
        c.expires > Date.now() &&
        readLocal(cacheFlag, false) &&
        c.state?.user &&
        readLocal<string>(scopeKey, '') === accountScope(c.state)
      ) {
        const safe = scopedState(c.state)
        setState(safe)
        snapshot.current = safe
      }
      if (c && (c.expires <= Date.now() || !c.state?.user?.course || !readLocal(scopeKey, '')))
        localStorage.removeItem(offlineKey)
    } finally {
      wait(false)
    }
  }, [update])
  useEffect(() => {
    const until = state.user?.course?.expiresAt
    let handle = 0
    const closeCourse = () => {
      const user = snapshot.current.user
      if (!user?.course) return
      update({ ...blank, user: { ...user, course: null } })
      void refresh()
    }
    const checkExpiry = () => {
      if (!until) return
      const remaining = Date.parse(until) - Date.now()
      if (remaining <= 0) closeCourse()
      else handle = window.setTimeout(checkExpiry, Math.min(remaining, 86400000))
    }
    checkExpiry()
    window.addEventListener('orbit:access-denied', closeCourse)
    return () => {
      clearTimeout(handle)
      window.removeEventListener('orbit:access-denied', closeCourse)
    }
  }, [state.user?.course?.expiresAt, update, refresh])
  useEffect(() => {
    setGoal(readLocal<Goal | null>(appKey(state) + 'goal', null))
  }, [state.user?.id])
  useEffect(() => {
    void refresh()
    const offline = () => connected(false)
    const change = () => setSystem(softTheme.matches)
    const install = (e: Event) => {
      e.preventDefault()
      prompt(e as InstallEvent)
    }
    const done = () => {
      installedNow(true)
      prompt(null)
    }
    const onFocus = () => {
      if (
        !location.pathname.startsWith('/play/') ||
        readLocal(scopeKey, '') !== accountScope(snapshot.current)
      )
        void refresh()
    }
    const switched = (event: StorageEvent) => {
      if (event.key !== scopeKey || readLocal(scopeKey, '') === accountScope(snapshot.current)) return
      wait(true)
      snapshot.current = blank
      setState(blank)
      open(null)
      void refresh()
    }
    window.addEventListener('storage', switched)
    window.addEventListener('beforeinstallprompt', install)
    window.addEventListener('appinstalled', done)
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    softTheme.addEventListener('change', change)
    return () => {
      window.removeEventListener('beforeinstallprompt', install)
      window.removeEventListener('appinstalled', done)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('storage', switched)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
      softTheme.removeEventListener('change', change)
    }
  }, [refresh])
  const sw = useRef<ReturnType<typeof registerSW> | null>(null)
  useEffect(() => {
    if (import.meta.env.PROD) sw.current = registerSW({ onNeedRefresh: () => upgrade(true) })
  }, [])
  useLayoutEffect(() => {
    document.documentElement.dataset.motion = motionOff ? 'off' : 'on'
    storeLocal('orbit-motion-off', motionOff)
  }, [motionOff])
  useLayoutEffect(() => {
    localStorage.setItem('orbit-theme', theme)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#171821' : '#f8f8fc')
  }, [theme, dark])
  useEffect(() => {
    window.scrollTo(0, 0)
    showSide(false)
    close()
  }, [pathname])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') showSide(false)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
  const login = useCallback(() => open('auth'), [])
  const shared = { state, update, refresh, toast, login }
  const track = state.user?.track
  const course = !!state.user?.course
  const editGoal = () => open('goal'),
    directions = () => open('directions')
  const screen = { ...shared, goal, editGoal, directions }
  function changeGoal(g: Goal | null) {
    if (!storeLocal(appKey(state) + 'goal', g)) return toast(t.noStore)
    setGoal(g)
    close()
    toast(g ? t.goalSaved : t.goalRemoved)
  }
  async function logout() {
    try {
      const guest = await post<State>('auth/logout/', {})
      localStorage.removeItem(offlineKey)
      localStorage.removeItem(cacheFlag)
      setCache(false)
      update(guest)
      navigate('/')
      toast(t.loggedOut)
    } catch {
      toast(t.offline)
    }
  }
  async function install() {
    if (installed) return toast(t.installed)
    if (!pendingInstall) {
      open('install')
      return
    }
    await pendingInstall.prompt()
    await pendingInstall.userChoice
    prompt(null)
  }
  const section = menu.find(([p]) => pathname === p)
  const title = pathname === '/profile' ? t.profile : section?.[1]
  const learnHeader = /^\/(cards|results|lesson|play)(\/|$)/.test(pathname)
  useEffect(() => {
    document.title = (title || t.description) + ' · ' + t.brand
  }, [title])
  function navItem([href, label, Icon]: (typeof menu)[number]) {
    const isParent =
      (href === '/learn' && /^\/(lesson|play\/(quiz|test))(\/|$)/.test(pathname)) ||
      (href === '/exam' && pathname.startsWith('/play/exam'))
    return (
      <NavLink
        key={href}
        to={href}
        className={({ isActive }) => 'nav-link' + (isActive || isParent ? ' selected' : '')}
        onClick={() => showSide(false)}
      >
        <Icon />
        <span>{label}</span>
        {href === '/cards' && state.due.length > 0 && <em>{state.due.length}</em>}
      </NavLink>
    )
  }
  return (
    <div className="layout">
      <button
        aria-label={t.close}
        tabIndex={-1}
        aria-hidden={!side}
        className={'scrim' + (side ? ' expanded' : '')}
        onClick={() => showSide(false)}
      />
      <aside ref={sidebar} className={'sidebar' + (side ? ' expanded' : '')}>
        <div className="brandline">
          <Link to="/" className="brand">
            <Orbit strokeWidth={2.25} />
            {t.brand}
          </Link>
          <button className="icon-btn close-side bare" aria-label={t.close} onClick={() => showSide(false)}>
            <X />
          </button>
        </div>
        <nav aria-label={t.topNav}>
          {menu.slice(0, 5).map(navItem)}
          <hr />
          {menu.slice(5, 7).map(navItem)}
        </nav>
        <div className="nav-end">
          {state.user?.staff && (
            <a className="nav-link" href="/admin/">
              <ShieldCheck />
              {t.openEditor}
            </a>
          )}
          {!installed && (
            <button
              className="nav-link"
              onClick={() => {
                showSide(false)
                void install()
              }}
            >
              <Download />
              {t.installTitle}
            </button>
          )}
          {navItem(menu[7])}
          <hr />
          <button
            className="user-link"
            onClick={() => {
              showSide(false)
              state.user ? navigate('/profile') : login()
            }}
          >
            <span className="avatar">
              {state.user ? state.user.name.slice(0, 1).toUpperCase() : <UserRound size={21} />}
            </span>
            <span>
              <strong>{state.user?.name || t.guest}</strong>
              <small>
                {state.user?.founderSubjects
                  ? t.founder
                  : state.user?.beta
                    ? t.beta
                    : state.user
                      ? t.account
                      : t.guestHint}
              </small>
            </span>
            <ChevronRight size={17} />
          </button>
        </div>
      </aside>
      <main>
        <div className="main-inner">
          <header className="top">
            <button className="icon-btn mobile-open" aria-label={t.openMenu} onClick={() => showSide(true)}>
              <Menu />
            </button>
            {learnHeader ? (
              <Link className="brand small-brand" to="/">
                <Orbit />
                {t.brand}
              </Link>
            ) : (
              <h1 className="page-title" key={title}>
                {title || t.brand}
              </h1>
            )}
            <div className="top-actions">
              <span className="date">
                <CalendarDays size={17} />
                {fmt(new Date(), { day: 'numeric', month: 'long', year: 'numeric' }).replace(' г.', '')}
              </span>
              {!loading && (
                <button
                  className="direction"
                  aria-expanded={modal === 'directions'}
                  onClick={track ? directions : state.user ? () => navigate('/profile') : login}
                >
                  <GraduationCap size={19} />
                  {state.user?.founderSubjects ? (
                    <span className="current-subject">{selectedTitle(state) || t.subjectsLink}</span>
                  ) : track ? (
                    t.tracks[track].short
                  ) : state.user ? (
                    t.profile
                  ) : (
                    t.signIn
                  )}
                  {track && <ChevronDown size={15} />}
                </button>
              )}
              <button
                className="icon-btn"
                title={t.themeSwitch}
                aria-label={t.themeSwitch}
                onClick={(e) => setTheme(dark ? 'light' : 'dark', e.currentTarget)}
              >
                {dark ? <Sun /> : <Moon />}
              </button>
            </div>
          </header>
          {!connection && (
            <div role="status" className="notice">
              <CloudOff size={19} />
              {t.offline}
              <button onClick={() => void refresh()}>{t.reconnect}</button>
            </div>
          )}
          {newVersion && (
            <div className="notice">
              {state.active ? t.updateHint : t.appReady}
              {!state.active && <button onClick={() => void sw.current?.(true)}>{t.refresh}</button>}
            </div>
          )}
          {loading ? (
            <div className="loader" role="status" aria-label={t.loading}>
              <Orbit />
            </div>
          ) : (
            <section key={accountScope(state) + pathname} className="page-enter">
              {course && connection && <ReviewSync {...shared} />}
              <Routes>
                <Route path="/" element={<Home {...screen} />} />
                {course ? (
                  <>
                    <Route path="/learn" element={<Catalog {...screen} />} />
                    <Route path="/saved" element={<Catalog {...screen} savedOnly />} />
                    <Route path="/lesson/:id" element={<LessonPage {...shared} />} />
                    <Route path="/cards/:id?" element={<CardsPage {...shared} />} />
                    <Route path="/play/:mode/:id?" element={<PlayPage {...shared} />} />
                    <Route path="/exam" element={<Exam {...shared} />} />
                    <Route path="/results/:id?" element={<ResultPage {...shared} />} />
                    <Route path="/stats" element={<Stats {...shared} />} />
                  </>
                ) : (
                  ['learn', 'saved', 'lesson', 'cards', 'play', 'exam', 'results', 'stats'].map((path) => (
                    <Route
                      key={path}
                      path={'/' + path + '/*'}
                      element={<TrackPending track={track} path={pathname} login={login} />}
                    />
                  ))
                )}
                <Route
                  path="/profile"
                  element={
                    <Profile
                      {...shared}
                      goal={goal}
                      editGoal={editGoal}
                      theme={theme}
                      setTheme={setTheme}
                      motionOff={motionOff}
                      setMotionOff={setMotionOff}
                      logout={logout}
                      install={install}
                      cache={cache}
                      setCache={(v) => {
                        setCache(v)
                        storeLocal(cacheFlag, v)
                        saveOffline(state)
                        if (!v) toast(t.cacheCleared)
                      }}
                    />
                  }
                />
                <Route
                  path="*"
                  element={
                    <Empty icon={<Compass />} title={t.notFound} subtitle={t.description}>
                      <Link className="btn primary" to="/">
                        {t.toHome}
                      </Link>
                    </Empty>
                  }
                />
              </Routes>
            </section>
          )}
        </div>
      </main>
      <nav ref={bottom} className="mobile-nav" aria-label={t.topNav}>
        {menu.slice(0, 5).map(navItem)}
      </nav>
      {modal === 'auth' && <AuthDialog update={update} toast={toast} close={close} />}
      {modal === 'goal' && (
        <GoalDialog
          subject={selectedTitle(state) || (track ? t.tracks[track].subject : '')}
          goal={goal}
          save={changeGoal}
          close={close}
        />
      )}
      {modal === 'directions' &&
        track &&
        (state.user?.founderSubjects ? (
          <SubjectPicker
            state={state}
            close={close}
            select={(next) => {
              if (
                readLocal(scopeKey, '') !== accountScope(snapshot.current) ||
                snapshot.current.user?.id !== next.user?.id
              )
                return
              update(next)
              close()
              if (/^\/(lesson|play|cards|results)\//.test(pathname)) navigate('/learn')
            }}
          />
        ) : (
          <Directions track={track} course={course} close={close} />
        ))}
      {modal === 'install' && (
        <Dialog title={t.installTitle} close={close}>
          <p className="subtle">{t.installDesc}</p>
          <button className="btn primary" onClick={close}>
            {t.close}
          </button>
        </Dialog>
      )}
      {message && !modal && (
        <div key={message} className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  )
}

class Boundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  render() {
    return this.state.error ? (
      <div className="empty-state">
        <h2>{t.catchError}</h2>
        <a className="btn primary" href="/">
          {t.toHome}
        </a>
      </div>
    ) : (
      this.props.children
    )
  }
}
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </Boundary>,
)
