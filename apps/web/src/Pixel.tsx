import { useEffect, useRef } from 'react'

export const scenes = [
  'Тема профиля',
  'Код в полночь',
  'Кольца Сатурна',
  'Двойная спираль',
  'Эликсир',
  'Сакура',
  'Волна синуса',
  'Долина пирамид',
  'Весы правосудия',
  'Степь',
  'Кот на крыше',
]
const palettes = [
  '101533 294482 e566b9 70fff1 35256c 12102e',
  '100d32 412182 9580fb ffb4c6 492599 1d1049',
  '08283d 067175 56cab7 b3ff79 165968 062339',
  '290c40 712690 e269cd 98ffce 61327c 240f42',
  '563481 e580ae ffd2af fff5d6 945988 411e56',
  '151444 373fbb 4ab5df 61ffec 263691 101438',
  '833768 f57959 ffd274 fff0a6 b25449 511f4b',
  '15193c 345093 c58096 ffd682 493a76 171539',
  '134277 5baac2 ffce7d fff8cb 387471 103e48',
  '181039 46328b f383ac fff4d6 3b2666 160f31',
].map((s) => s.split(' ').map((c) => '#' + c))
function render(ctx: CanvasRenderingContext2D, id: number, t: number) {
  const [sky, mid, haze, light, far, ink] = palettes[id - 1]
  const { sin, cos, round, sqrt } = Math
  let seed = id * 719
  const rand = (n: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n)
  function rect(x: number, y: number, w: number, h: number, c: string) {
    ctx.fillStyle = c
    ctx.fillRect(round(x), round(y), round(w), round(h))
  }
  function disk(x: number, y: number, r: number, c: string) {
    for (let j = -r; j <= r; j++) {
      const d = round(sqrt(r * r - j * j))
      rect(x - d, y + j, d * 2 + 1, 1, c)
    }
  }
  const grad = ctx.createLinearGradient(0, 0, 0, 48)
  grad.addColorStop(0, sky)
  grad.addColorStop(0.55, mid)
  grad.addColorStop(1, haze)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 192, 64)
  for (let i = 0; i < 78; i++) {
    const x = rand(192),
      y = rand(39),
      k = sin(t * 0.21 + i * 32)
    rect(x, y, 1, 1, k > 0.5 ? 'white' : light + '80')
    if (i % 7 === 0 && k > 0.7) {
      rect(x - 1, y, 3, 1, light)
      rect(x, y - 1, 1, 3, light)
    }
  }
  for (let i = 0; i < 16; i++) {
    const x = ((rand(220) + Math.floor(t / 5)) % 220) - 28,
      y = 25 + rand(21)
    rect(x, y, 8 + rand(28), 1, haze + '80')
    rect(x + 4, y - 1, rand(10), 1, haze + '50')
  }
  if (id !== 2) disk(id === 10 ? 146 : 104, id === 10 ? 21 : 34, id === 10 ? 14 : 9, light)
  for (let x = 0; x < 192; x++) {
    const h = round(41 + sin(x / 12 + id) * 4 + cos(x / 6) * 2 + rand(2))
    rect(x, h, 1, 50 - h, far)
  }
  rect(0, 49, 192, 15, mid)
  for (let i = 0; i < 115; i++) {
    const y = rand(15),
      x = rand(192)
    rect(x + sin(i + t * 0.24) * 2, y + 49, rand(7) + 1, 1, Math.abs(x - 104) < 5 + y ? light : haze + '70')
  }
  if ([1, 6, 10].includes(id)) {
    for (let i = 0; i < 30; i++) {
      const x = rand(192),
        y = 30 + rand(27)
      rect(x, y, 10, 40, ink)
      rect(x + 3, y - 4, 1, 4, ink)
      for (let j = y + 2; j < 63; j += 4)
        for (let a = 1; a < 9; a += 3) if (rand(3) === 0) rect(x + a, j, 2, 2, rand(2) ? haze : light)
    }
  } else {
    for (let x = 0; x < 192; x += 2) {
      const y = 56 + round(sin(x * 0.08) * 4)
      rect(x, y, 2, 14, ink)
      if (rand(3) === 0 && id !== 7) {
        const h = rand(9) + 1
        for (let j = 0; j < h; j++) rect(x - round(j / 4), y - h + j, 1 + 2 * round(j / 4), 2, ink)
      }
    }
  }
  const b = round(sin(t * 0.16) * 2)
  if (id === 1) {
    rect(115, 15, 49, 33, ink)
    rect(117, 16, 45, 29, mid)
    rect(119, 18, 41, 25, sky)
    rect(135, 47, 9, 4, ink)
    rect(128, 51, 23, 2, light)
    for (let i = 0; i < 6; i++) {
      const x = 122 + [0, 3, 6, 6, 3, 0][i],
        y = 21 + i * 3
      rect(x, y, 6, 1, i % 2 ? haze : light)
      rect(x + 8, y, 6 + rand(12), 1, i % 2 ? light : 'white')
    }
    if (t % 10 < 6) rect(122, 39, 4, 2, light)
  } else if (id === 2) {
    const y = 26 + b
    disk(140, y, 18, '#ff8f98')
    disk(138, y - 2, 16, light)
    for (let j = -15; j < 16; j += 4) {
      const d = round(sqrt(256 - j * j))
      rect(138 - d, y + j, 2 * d, 2, j < 0 ? '#ffe1a9' : '#f78aa9')
    }
    for (let x = -34; x <= 34; x++) {
      const d = sqrt(1 - (x * x) / 1156) * 5
      rect(140 + x, y - x * 0.29 + d, 1, 3, '#ffe3ac')
      if (Math.abs(x) > 17) rect(140 + x, y - x * 0.29 - d, 1, 2, haze)
    }
    disk(177, 12 - b, 3, '#fff4bc')
  } else if (id === 3) {
    for (let i = 0; i < 51; i++) {
      const z = sin(i * 0.17 + t * 0.12) * 11
      if (i % 4 === 0) rect(142 - Math.abs(z), 6 + i, Math.abs(z) * 2, 1, '#bcfffd')
      rect(141 + z, 6 + i, 3, 2, light)
      rect(141 - z, 6 + i, 3, 2, '#ffa2cb')
    }
  } else if (id === 4) {
    for (let j = 0; j < 34; j++) {
      const d = Math.min(17, 5 + Math.max(0, j - 11) * 0.8)
      rect(142 - d, 18 + j, d * 2, 1, '#fff2ff')
      rect(144 - d, 18 + j, d * 2 - 4, 1, j > 21 + b ? light : sky)
    }
    rect(124, 51, 36, 2, 'white')
    rect(135, 16, 14, 3, 'white')
    for (let j = 0; j < 9; j++) {
      const y = (t + j * 9) % 38
      disk(142 + sin(y * 0.32 + j) * 4, 44 - y, (j % 2) + 1, y < 6 ? mid : light)
    }
  } else if (id === 5) {
    for (let i = 0; i < 35; i++) rect(157 + sin(i * 0.17) * 4, 60 - i, 5, 1, ink)
    for (let j = 0; j < 34; j++) {
      const x = 120 + rand(69),
        y = 11 + rand(17) + Math.abs(x - 154) * 0.24
      disk(x, y, 6 + rand(4), far)
      disk(x, y - 4, 6, haze)
      disk(x - 2, y - 6, 3, '#fff0df')
    }
    for (let i = 0; i < 24; i++)
      rect((192 + rand(192) - (t % 192)) % 192, (rand(64) + t) % 64, 2, 1, '#ffddef')
  } else if (id === 6) {
    for (let i = 0; i < 192; i += 8) rect(i, 0, 1, 64, '#ffffff22')
    for (let i = 0; i < 64; i += 8) rect(0, i, 192, 1, '#ffffff22')
    for (let i = 0; i < 192; i++) {
      rect(i, 30 + sin(i * 0.09 + t * 0.09) * 16, 1, 3, light)
      rect(i, 30 + cos(i * 0.09 + t * 0.09) * 16, 1, 2, '#ffb6ec')
    }
    disk(140, 31 + sin(140 * 0.09 + t * 0.09) * 16, 3, 'white')
  } else if (id === 7) {
    for (const [x, y] of [
      [90, 27],
      [167, 30],
      [135, 13],
    ])
      for (let j = 0; j < 54 - y; j++) {
        rect(x - j, y + j, j * 2 + 1, 1, far)
        rect(x - j, y + j, j * 0.77 + 1, 1, j % 5 ? haze : '#f5a059')
      }
    for (let i = 0; i < 4; i++) {
      const x = 60 + i * 9 + (t % 60),
        y = 12 + (i % 2) * 4
      rect(x, y, 2, 1, ink)
      rect(x + 2, y + 1, 1, 1, ink)
      rect(x + 3, y, 2, 1, ink)
    }
  } else if (id === 8) {
    rect(140, 9, 3, 43, light)
    rect(128, 51, 27, 3, light)
    disk(141, 10, 3, light)
    for (let j = -20; j <= 20; j++) rect(141 + j, 18 + j * b * 0.08, 1, 2, light)
    for (const sign of [-1, 1]) {
      const x = 141 + sign * 20,
        y = 18 + sign * b * 1.6
      for (let j = 0; j <= 16; j++) {
        rect(x - j / 2, y + j, 1, 1, light)
        rect(x + j / 2, y + j, 1, 1, light)
      }
      for (let j = 0; j < 5; j++) rect(x - 10 + j, y + 16 + j, 21 - j * 2, 1, light)
    }
  } else if (id === 9) {
    rect(0, 48, 192, 16, far)
    for (let i = 0; i < 95; i++) rect(rand(192) + b, 49 + rand(15), rand(5), 1, ink)
    for (let j = 0; j < 14; j++) rect(135 - j * 1.4, 28 + j, 15 + j * 2.8, 1, light)
    rect(117, 41, 51, 14, light)
    rect(117, 43, 51, 3, '#b03f43')
    rect(117, 52, 51, 2, '#b03f43')
    rect(136, 42, 12, 13, ink)
    for (let i = 0; i < 8; i++) disk(142 + sin((i + t / 5) * 0.8) * 3, 26 - (i * 3 + (t % 3)), 1, '#ffffff77')
  } else {
    rect(88, 52, 110, 14, ink)
    disk(144, 45, 9, ink)
    disk(144, 35, 8, ink)
    for (let j = 0; j < 7; j++) {
      rect(136, 24 + j, j, 1, ink)
      rect(153 - j, 24 + j, j, 1, ink)
    }
    for (let j = 0; j < 22; j++) rect(150 + j, 49 + sin(j * 0.22 + t * 0.12) * j * 0.25, 3, 3, ink)
    if (t % 36 > 2) {
      rect(140, 35, 2, 1, light)
      rect(147, 35, 2, 1, light)
    }
  }
}
export function Pixel({ scene, still = false }: { scene: number; still?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current!,
      ctx = el.getContext('2d')
    if (!ctx || !palettes[scene - 1]) return
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0,
      shown = false,
      timer: number | undefined
    const paint = () => render(ctx, scene, frame++)
    function sync() {
      clearInterval(timer)
      if (
        shown &&
        !still &&
        !document.hidden &&
        !motion.matches &&
        document.documentElement.dataset.motion !== 'off'
      )
        timer = window.setInterval(paint, 125)
    }
    paint()
    if (still) return
    const observer = new IntersectionObserver(([entry]) => {
      shown = entry.isIntersecting
      sync()
    })
    observer.observe(el)
    const prefs = new MutationObserver(sync)
    prefs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
    document.addEventListener('visibilitychange', sync)
    motion.addEventListener('change', sync)
    return () => {
      observer.disconnect()
      prefs.disconnect()
      clearInterval(timer)
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [scene, still])
  return <canvas className="pixel-scene" aria-hidden="true" width={192} height={64} ref={ref} />
}
