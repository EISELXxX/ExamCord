import { useLayoutEffect, useRef, type ReactNode, type SyntheticEvent, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'

export const canAnimate = (systemReduced: boolean, userReduced: boolean) => !systemReduced && !userReduced

function enabled() {
  return canAnimate(
    matchMedia('(prefers-reduced-motion: reduce)').matches,
    document.documentElement.dataset.motion === 'off',
  )
}

export function revealCircle(width: number, height: number, x: number, y: number) {
  return Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y)))
}

// Take one snapshot per deliberate theme change. Keep regular page navigation live.
let themeTransition: ViewTransition | undefined
export function revealTheme(trigger: HTMLElement, change: () => void) {
  if (!enabled() || typeof document.startViewTransition !== 'function') return change()
  themeTransition?.skipTransition()
  const box = trigger.getBoundingClientRect()
  const x = box.left + box.width / 2,
    y = box.top + box.height / 2
  const root = document.documentElement
  root.style.setProperty('--theme-origin', x + 'px ' + y + 'px')
  root.style.setProperty('--theme-radius', revealCircle(innerWidth, innerHeight, x, y) + 'px')
  root.dataset.reveal = 'theme'
  const transition = document.startViewTransition(() => flushSync(change))
  themeTransition = transition
  const reset = () => {
    if (themeTransition !== transition) return
    themeTransition = undefined
    delete root.dataset.reveal
    root.style.removeProperty('--theme-origin')
    root.style.removeProperty('--theme-radius')
  }
  transition.finished.then(reset, reset)
}

// The highlight moves independently of text, focus, and hit targets.
export function useRail<T extends HTMLElement>(
  value: string | number | boolean,
  selector = '.nav-link.selected',
) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const target = root.querySelector<HTMLElement>(selector)
    if (!target) {
      delete root.dataset.rail
      return
    }
    const place = () => {
      if (!target.offsetWidth) return
      const style = root.style
      style.setProperty('--rail-x', target.offsetLeft + 'px')
      style.setProperty('--rail-y', target.offsetTop + 'px')
      style.setProperty('--rail-w', target.offsetWidth + 'px')
      style.setProperty('--rail-h', target.offsetHeight + 'px')
      root.dataset.rail = 'active'
    }
    place()
    const size = new ResizeObserver(place)
    size.observe(root)
    size.observe(target)
    return () => size.disconnect()
  }, [value, selector])
  return ref
}

export function Choices({
  active,
  children,
  className = 'segmented',
}: {
  active: string | number | boolean
  children: ReactNode
  className?: string
}) {
  const ref = useRail<HTMLDivElement>(active, 'button[aria-pressed="true"]')
  return (
    <div ref={ref} className={'choices ' + className}>
      {children}
    </div>
  )
}

// The email, ID and registration forms have different natural heights.
export function useFormResize(method: string, error: string) {
  const form = useRef<HTMLFormElement>(null)
  const last = useRef(0)
  useLayoutEffect(() => {
    const dialog = form.current?.closest('dialog')
    if (!dialog) return
    const from = last.current
    const to = dialog.offsetHeight
    last.current = to
    if (!from || from === to || !enabled() || !dialog.animate) return
    const animation = dialog.animate(
      [
        { height: from + 'px', overflow: 'clip' },
        { height: to + 'px', overflow: 'clip' },
      ],
      { duration: 215, easing: 'cubic-bezier(.2,.78,.22,1)' },
    )
    return () => {
      last.current = dialog.offsetHeight || to
      animation.cancel()
    }
  }, [method, error])
  return form
}

// Use the native modal focus trap through the exit, including Esc and backdrop clicks.
export function usePopup(close: () => void) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const previous = document.body.style.overflow
    el.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      el.close()
      document.body.style.overflow = previous
    }
  }, [])
  function dismiss() {
    const el = ref.current
    if (!el || !enabled() || !el.getAnimations) return close()
    if (el.dataset.closing) return
    el.dataset.closing = 'true'
    const exit = el.getAnimations().find((a) => (a as CSSAnimation).animationName === 'popup-out')
    if (!exit) return close()
    const finish = () => {
      if (ref.current === el) close()
    }
    exit.finished.then(finish, finish)
  }
  return {
    dismiss,
    props: {
      ref,
      onCancel: (e: SyntheticEvent<HTMLDialogElement>) => {
        e.preventDefault()
        dismiss()
      },
      onClick: (e: MouseEvent<HTMLDialogElement>) => {
        if (e.target === e.currentTarget) dismiss()
      },
    },
  }
}

// A handful of vector glints on an oval track. They never capture input.
export function OrbitArt({ src }: { src: string }) {
  return (
    <div className="orbit-art" aria-hidden="true">
      <span className="art-orbit">
        <i />
      </span>
      <span className="art-spark" />
      <span className="art-spark" />
      <img src={src} alt="" />
    </div>
  )
}
