import { Journey,Welcome } from './Journey'
import {Trophy} from 'lucide-react'
import {Achievements} from './Growth'
import {awards,unlocked} from './Awards'
import {SocialShell,FriendsButton,AccountFace} from './Social'
import { Planner } from './EntPlanner'
import { Target } from 'lucide-react'
import { bind, isCurrent, leave, matchesCache, pendingLogout, watchSession } from './session'
import { Library } from './Library'
import { LibraryBig } from 'lucide-react'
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
  Settings,
  Sun,
  Timer,
  UserRound,
  X,
  Compass,
  ShieldCheck,
  CalendarDays,
} from 'lucide-react'
import {
  blank,
  getState,
  flushLogout,
  stale,
  scopedState,
  selectedSpace,
  maxScore,
  selectedTitle,
  type State,
} from './api'
import { appKey, dateKey, fmt, historyNotesOnly, readLocal, storeLocal, type Goal } from './logic'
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
type Modal = 'register' | 'auth' | 'goal' | 'directions' | 'install' | null
const menu = [
  ['/', t.home, House],
  ['/learn', t.learn, BookOpen],
  ['/cards', t.reviews, Layers],
  ['/exam', t.exam, Timer],
  ['/stats', t.stats, ChartNoAxesColumn],
  ['/books', t.books, LibraryBig],
  ['/saved', t.saved, Bookmark],
  ['/results', t.results, ClipboardList],
  ['/profile', t.settings, Settings],
  ['/plan', 'Моя цель ЕНТ', Target],
  ['/achievements', 'Достижения', Trophy],
] as const
const softTheme = window.matchMedia('(prefers-color-scheme:dark)')
const offlineKey = 'orbit:offline'
const scopeKey = 'orbit:account-scope'
const accountScope = (s: State) =>
  s.user
    ? [s.user.id, s.user.track, s.user.course?.subject || 'closed-' + (s.user.selectedSubject || '')].join(
        ':',
      )
    : 'guest'
const cacheFlag = 'orbit-cache'
function forget(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    /* blocked storage */
  }
}
const lastTheme = (() => {
  try {
    return (localStorage.getItem('orbit-theme') || 'system') as Preference
  } catch {
    return 'system' as Preference
  }
})()
const cached = () => readLocal<{ expires: number; state: State } | null>(offlineKey, null)

function saveOffline(data: State) {
  if (!data.user?.course || !readLocal(cacheFlag, false)) {
    forget(offlineKey)
    return
  }
  const snapshot = {
    ...blank,
    topics: data.topics,
    read: data.read,
    reviewed: data.reviewed,
    due: data.due,
    saved: data.saved,
    user: data.user ? { ...data.user, intake:undefined, placement:undefined, staff: false, email: '' } : null,
  }
  const expires = Date.now() + 7 * 86400000
  const until = data.user.course.expiresAt
  return storeLocal(offlineKey, {
    expires: until ? Math.min(expires, Date.parse(until)) : expires,
    state: snapshot,
  })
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
  const [intro,setIntro]=useState(()=>!readLocal('entcord:intro',false))
  useEffect(()=>{if(state.user&&intro){storeLocal('entcord:intro',true);setIntro(false)}},[state.user,intro])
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
    if (!isCurrent()) return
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
    if (!old.user && s.user && !s.user.beta && s.user.track) {
      const guest = readLocal<Goal | null>('orbit:guest:goal', null)
      if (guest && readLocal(appKey(s) + 'goal', null) === null) {
        storeLocal(appKey(s) + 'goal', guest)
        forget('orbit:guest:goal')
      }
    }
    if (accountScope(s) !== accountScope(old) || s.user?.session !== old.user?.session) {
      say('')
      clearTimeout(timer.current)
      if (!s.user || (old.user && s.user?.id !== old.user.id)) {
        forget(cacheFlag)
        setCache(false)
      }
      forget(offlineKey)
      open(null)
      setGoal(readLocal<Goal | null>(appKey(s) + 'goal', null))
    }
    bind(s.user?.session || '', accountScope(s))
    storeLocal(scopeKey, accountScope(s))
    if(old.user?.growth && s.user?.growth && old.user.session===s.user.session && old.user.id===s.user.id){
      const prior=unlocked(old.user.growth)
      const won=unlocked(s.user.growth).filter(k=>!prior.includes(k))
      if(won.length) toast('🏆 '+won.map(k=>awards[k][0]).join(' · '))
    }
    snapshot.current = s
    setState(s)
    wait(false)
    connected(true)
    if (saveOffline(s) === false) {
      forget(offlineKey)
      forget(cacheFlag)
      setCache(false)
      toast(t.noStore)
    }
  }, [])
  const clearView = useCallback(() => {
    ++tick.current
    snapshot.current = blank
    setState(blank)
    setGoal(null)
    setCache(false)
    open(null)
    say('')
    clearTimeout(timer.current)
    wait(false)
  }, [])
  const refresh = useCallback(async () => {
    const revision = ++tick.current
    try {
      if (pendingLogout()) {
        await flushLogout()
        if (revision !== tick.current || pendingLogout()) return
      }
      const s = await getState()
      if (revision === tick.current) update(s)
    } catch (error) {
      if (revision !== tick.current || stale(error)) return
      connected(false)
      if (pendingLogout() || !(error instanceof Error && error.message === 'offline')) return
      const c = cached()
      if (
        !snapshot.current.user &&
        c &&
        c.expires > Date.now() &&
        readLocal(cacheFlag, false) &&
        c.state?.user?.session &&
        matchesCache(c.state.user.session, accountScope(c.state))
      ) {
        const safe = scopedState(c.state)
        bind(c.state.user.session, accountScope(c.state))
        setState(safe)
        snapshot.current = safe
      }
      if (c && c.expires <= Date.now()) forget(offlineKey)
    } finally {
      if (revision === tick.current) wait(false)
    }
  }, [update])
  useLayoutEffect(
    () =>
      watchSession(() => {
        clearView()
        void refresh()
      }),
    [clearView, refresh],
  )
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
    const denied = () => {
      forget(offlineKey)
      forget(cacheFlag)
      bind('', 'guest')
      clearView()
      toast(t.checkAccess)
    }
    window.addEventListener('orbit:access-denied', denied)
    return () => {
      clearTimeout(handle)
      window.removeEventListener('orbit:access-denied', denied)
    }
  }, [state.user?.course?.expiresAt, update, refresh])
  useEffect(() => {
    setGoal(readLocal<Goal | null>(appKey(state) + 'goal', null))
  }, [state.user?.id, state.user?.selectedSubject])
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
    try {
      localStorage.setItem('orbit-theme', theme)
    } catch {
      /* use tab preference */
    }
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
  const space = selectedSpace(state)
  const plan=state.user?.planner
  const slot=plan?.rows.findIndex(row=>row.code===space?.code)??-1
  const activePlan=slot>=0?plan?.plan:null
  const shownGoal=activePlan?{score:activePlan.scores[slot],date:activePlan.date}:goal
  const editGoal = () => activePlan?navigate('/plan'):open('goal'),
    directions = () => open('directions')
  const screen = { ...shared, goal:shownGoal, editGoal, directions }
  function changeGoal(g: Goal | null) {
    if (!storeLocal(appKey(state) + 'goal', g)) return toast(t.noStore)
    setGoal(g)
    close()
    toast(g ? t.goalSaved : t.goalRemoved)
  }
  function logout() {
    if (!isCurrent()) return
    leave()
    forget(offlineKey)
    forget(cacheFlag)
    forget(scopeKey)
    clearView()
    connected(false)
    navigate('/', { replace: true })
    toast(t.loggedOut)
    void refresh()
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
  const notesOnly = historyNotesOnly(state.topics) && !state.examReady && !state.active
  const primaryLinks = notesOnly ? [menu[0], menu[1], menu[4]] : menu.slice(0, 5)
  const title = pathname.startsWith('/books/') ? t.books : pathname === '/profile' ? t.profile : section?.[1]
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
    <SocialShell key={state.user?.session||'guest'} id={state.user?.id} name={state.user?.name} path={pathname} connected={connection} exam={state.active?.mode==='exam'}>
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
            <img src="/entcord.svg" alt="" />
            {t.brand}
          </Link>
          <button className="icon-btn close-side bare" aria-label={t.close} onClick={() => showSide(false)}>
            <X />
          </button>
        </div>
        <nav aria-label={t.topNav}>
          {primaryLinks.map(navItem)}
          {state.user?.planner && navItem(menu[9])}
          {state.user && navItem(menu[10])}
          <hr />
          {menu.slice(course && state.user?.course?.subject === 'informatics' ? 5 : 6, 8).map(navItem)}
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
          {navItem(menu[8])}
          <hr />
          <button
            className="user-link"
            onClick={() => {
              showSide(false)
              state.user ? navigate('/profile') : login()
            }}
          >
            <AccountFace fallback={state.user ? state.user.name.slice(0, 1).toUpperCase() : <UserRound size={21} />}/>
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
              <Link className={state.user ? "brand small-brand compact-brand" : "brand small-brand"} aria-label={t.brand} to="/">
                <img src="/entcord.svg" alt="" />
                {t.brand}
              </Link>
            ) : (
              <h1 className="page-title" key={title}>
                {title || t.brand}
              </h1>
            )}
            <div className="top-actions">
              <FriendsButton/>
              <span className="date">
                <CalendarDays size={17} />
                {fmt(new Date(), { day: 'numeric', month: 'long', year: 'numeric' }).replace(' г.', '')}
              </span>
              {!loading && (
                <button
                  className="direction"
                  aria-haspopup={track ? 'dialog' : undefined}
                  aria-label={
                    track
                      ? t.subjectsLink + ' · ' + (selectedTitle(state) || t.tracks[track].short)
                      : undefined
                  }
                  aria-expanded={modal === 'directions'}
                  onClick={track ? directions : state.user ? () => navigate('/profile') : login}
                >
                  <GraduationCap size={19} />
                  {space || state.user?.founderSubjects ? (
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
              {pendingLogout() ? t.exitPending : t.offline}
              <button onClick={() => void refresh()}>{t.reconnect}</button>
            </div>
          )}
          {state.user && <ReviewSync key={accountScope(state)} {...shared} />}
          {newVersion && (
            <div className="notice">
              {state.active ? t.updateHint : t.appReady}
              {!state.active && <button onClick={() => void sw.current?.(true)}>{t.refresh}</button>}
            </div>
          )}
          {loading ? (
            <div className="loader" role="status" aria-label={t.loading}>
              <img src="/entcord.svg" alt="" />
            </div>
          ) : (
            <section key={accountScope(state) + state.user?.session + pathname} className="page-enter">
              {state.user && connection && (pathname==='/profile'||pathname==='/stats') && <Journey settings={pathname==='/profile'} state={state} update={update}/>}
              <Routes>
                {state.user && <Route path="/achievements" element={<Achievements state={state}/>}/>}
                {state.user?.planner && <Route path="/plan" element={<Planner {...shared}/>}/>}
                <Route path="/" element={<Home {...screen} />} />
                {course ? (
                  <>
                    {state.user?.course?.subject === 'informatics' && (
                      <Route path="/books/:id?" element={<Library />} />
                    )}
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
                  ['books', 'learn', 'saved', 'lesson', 'cards', 'play', 'exam', 'results', 'stats'].map(
                    (path) => (
                      <Route
                        key={path}
                        path={'/' + path + '/*'}
                        element={
                          <TrackPending
                            track={track}
                            path={pathname}
                            login={login}
                            space={space}
                            directions={directions}
                          />
                        }
                      />
                    ),
                  )
                )}
                <Route
                  path="/profile"
                  element={
                    <Profile
                      {...shared}
                      goal={shownGoal}
                      editGoal={editGoal}
                      theme={theme}
                      setTheme={setTheme}
                      motionOff={motionOff}
                      setMotionOff={setMotionOff}
                      logout={logout}
                      install={install}
                      cache={cache}
                      setCache={(v) => {
                        if (!v) forget(offlineKey)
                        if (!storeLocal(cacheFlag, v) || saveOffline(state) === false) {
                          forget(cacheFlag)
                          forget(offlineKey)
                          setCache(false)
                          return toast(t.noStore)
                        }
                        setCache(v)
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
        {notesOnly ? [...primaryLinks, menu[6]].map(navItem) : primaryLinks.map(navItem)}
      </nav>
      {!loading && !state.user && !modal && intro && <Welcome done={mode=>{storeLocal('entcord:intro',true);setIntro(false);if(mode)open(mode)}}/>}
      {(modal === 'auth'||modal==='register') && <AuthDialog registerFirst={modal==='register'} update={s=>{update(s);if(modal==='register')navigate('/profile')}} toast={toast} close={close} />}
      {modal === 'goal' && (
        <GoalDialog
          subject={selectedTitle(state) || (track ? t.tracks[track].subject : '')}
          maximum={maxScore(state)}
          goal={goal}
          save={changeGoal}
          close={close}
        />
      )}
      {modal === 'directions' &&
        track &&
        (state.user?.subjects?.length || state.user?.founderSubjects ? (
          <SubjectPicker
            state={state}
            close={close}
            select={(next) => {
              if (!isCurrent() || snapshot.current.user?.id !== next.user?.id) return
              update(next)
              close()
              navigate('/', { replace: true })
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
    </div></SocialShell>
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
