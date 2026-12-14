// A marker is shared between tabs. The public session tag is not an auth cookie.
// An independent cookie also survives full or disabled Web Storage on offline logout.
const key = 'orbit:session-v2'
const cookie = 'orbit_epoch'
let memory = ''
let generation = 0
let current = readMarker()
let principal = ''
let channel: BroadcastChannel | undefined

export function cookieValue(name: string) {
  try {
    return (
      document.cookie
        .split('; ')
        .find((x) => x.startsWith(name + '='))
        ?.slice(name.length + 1) || ''
    )
  } catch {
    return ''
  }
}

function readMarker() {
  if (typeof window === 'undefined') return ''
  const value = cookieValue(cookie)
  if (value) return value
  try {
    return localStorage.getItem(key) || memory
  } catch {
    return memory
  }
}
function mark(value: string) {
  generation++
  current = memory = value
  try {
    document.cookie = cookie + '=' + value + '; Path=/; SameSite=Lax; Max-Age=31536000'
  } catch {
    /* localStorage fallback */
  }
  try {
    localStorage.setItem(key, value)
  } catch {
    /* cookie fallback */
  }
  channel?.postMessage(value)
}
export function isCurrent() {
  return current === readMarker()
}
export function capture() {
  const epoch = generation
  return () => epoch === generation && isCurrent()
}
export function tag() {
  return principal
}
export function currentCourse() {
  const prefix = 'in.' + principal + '.'
  if (!principal || !current.startsWith(prefix)) return undefined
  const course = decodeURIComponent(current.slice(prefix.length)).split(':')[2]
  return course?.startsWith('closed') ? undefined : course
}
export function canDeliver(owner: number, subject: string) {
  if (!principal || !isCurrent()) return false
  const prefix = 'in.' + principal + '.'
  if (!current.startsWith(prefix)) return false
  const [id, , course] = decodeURIComponent(current.slice(prefix.length)).split(':')
  return id === String(owner) && course === subject
}
export function pendingLogout() {
  return current.startsWith('out.') ? current.slice(4) : ''
}
export function bind(tag: string, scope: string) {
  principal = tag
  const next = tag ? 'in.' + tag + '.' + encodeURIComponent(scope) : 'guest'
  if (current !== next) mark(next)
}
export function matchesCache(tag: string, scope: string) {
  return !!tag && current === readMarker() && current === 'in.' + tag + '.' + encodeURIComponent(scope)
}
export function leave() {
  const previous = principal
  principal = ''
  mark(previous ? 'out.' + previous : 'guest')
}
export function watchSession(reset: () => void) {
  function check() {
    const value = readMarker()
    if (value === current) return
    current = value
    generation++
    principal = ''
    reset()
  }
  function message(e: MessageEvent) {
    if (!cookieValue(cookie) && typeof e.data === 'string') memory = e.data
    check()
  }
  try {
    channel = new BroadcastChannel('orbit-session')
    channel.onmessage = message
  } catch {
    /* storage + pageshow fallback */
  }
  window.addEventListener('storage', check)
  window.addEventListener('pageshow', check)
  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
  return () => {
    channel?.close()
    channel = undefined
    window.removeEventListener('storage', check)
    window.removeEventListener('pageshow', check)
    window.removeEventListener('focus', check)
    document.removeEventListener('visibilitychange', check)
  }
}
