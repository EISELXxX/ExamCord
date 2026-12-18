import { useId, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { ru as t } from './learning.ru'
import './study-figure.css'

type Stroke = { path: string; label: string; at: [number, number] }
type Diagram = {
  title: string
  rows: string[][]
  sketch?: Stroke[]
  links: [number, number][]
  steps: { mark: number[]; note: string }[]
}

function label(value: unknown, max: number) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

// Lesson authors supply only text and indexes. Coordinates, paths and styles belong to ENTcord.
export function parseDiagram(source: string): Diagram | null {
  if (source.length > 6000) return null
  try {
    const d: Diagram = JSON.parse(source)
    if (!label(d.title, 120) || !Array.isArray(d.rows) || d.rows.length > 5 ||
      !d.rows.every(row => Array.isArray(row) && row.length && row.length <= 4 &&
        row.every(cell => label(cell, Math.floor(39 / row.length))))) return null
    // A sketch contains only numeric SVG geometry. No HTML, CSS, URLs or arbitrary attributes.
    if (d.sketch !== undefined && (!Array.isArray(d.sketch) || !d.sketch.length || d.sketch.length > 16 ||
      d.rows.length || !Array.isArray(d.links) || d.links.length || !d.sketch.every(s =>
        label(s.label, 25) && label(s.path, 900) && /^M[MLHVQCZ0-9 ,.-]+$/.test(s.path) &&
        Array.isArray(s.at) && s.at.length === 2 &&
        s.at.every((p, i) => Number.isFinite(p) && p >= 0 && p <= (i ? 200 : 360))))) return null
    const size = d.sketch?.length ?? d.rows.flat().length
    if (!size) return null
    function index(n: number) {
      return Number.isInteger(n) && n >= 0 && n < size
    }
    if (!Array.isArray(d.links) || d.links.length > 24 || !d.links.every(edge =>
      Array.isArray(edge) && edge.length === 2 && edge.every(index) && edge[0] !== edge[1])) return null
    if (!Array.isArray(d.steps) || !d.steps.length || d.steps.length > 10 || !d.steps.every(s =>
      label(s.note, 400) && Array.isArray(s.mark) && s.mark.length && s.mark.length <= size &&
      s.mark.every(index))) return null
    return d
  } catch {
    return null
  }
}

// The first render and the reading timer should only see words a student can read.
export function diagramText(markdown: string) {
  return markdown.replace(/^ {0,3}(`{3,}|~{3,})orbit-(?:radix|board)[ \t]*\r?\n([\s\S]*?)^ {0,3}\1[ \t]*\r?$/gm, '$2').replace(
    /^ {0,3}(`{3,}|~{3,})orbit[ \t]*\r?\n([\s\S]*?)(?:^ {0,3}\1[ \t]*\r?$|(?![\s\S]))/gm,
    (_, _fence, source: string) => {
      const figure = parseDiagram(source)
      return figure ? [figure.title, ...figure.steps.map(step => step.note)].join('\n') : t.figureError
    },
  )
}

export function StudyFigure({ source }: { source: string }) {
  const data = parseDiagram(source)
  return data ? <Figure key={source} data={data} /> : <p>{t.figureError}</p>
}

function Figure({ data: { rows, sketch, links, title, steps } }: { data: Diagram }) {
  const [index, move] = useState(0)
  const [expanded, expand] = useState(false)
  const id = useId()
  const { mark, note } = steps[index]
  const cells = rows.flatMap((row, i) => row.map((text, j) => ({
    x: (j + 0.5) * 360 / row.length,
    y: 25 + i * 64,
    width: Math.min(238, 360 / row.length - (links.length ? 24 : 8)),
    text,
  })))
  const description = sketch?.map(s => s.label).join(', ') ?? [
    ...rows.map(row => row.join(', ')),
    ...links.map(([a, b]) => cells[a].text + ' → ' + cells[b].text),
  ].join('. ')
  return (
    <figure className="study-figure">
      <figcaption>{title}</figcaption>
      <svg role="img" aria-label={description} viewBox={'0 0 360 ' + (sketch ? 205 : rows.length * 64 - 14)}>
        {sketch?.map(({ path, label, at: [x, y] }, i) => (
          <g key={i} className={mark.includes(i) ? 'lit' : ''}>
            <path className="study-stroke" d={path} />
            <text x={x} y={y} textAnchor="middle" fontSize="14">{label}</text>
          </g>
        ))}
        <defs>
          <marker id={id} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0 0 L6 3 L0 6 Z" fill="var(--lr-muted)" />
          </marker>
        </defs>
        {links.map(([a, b], i) => {
          const from = cells[a], to = cells[b]
          const dx = to.x - from.x, dy = to.y - from.y
          // End each connector at the border, keeping its arrowhead outside the node.
          const trim = Math.min((to.width / 2 + 2) / Math.abs(dx), 20 / Math.abs(dy))
          return <line key={i} x1={from.x} y1={from.y} x2={to.x-dx*trim} y2={to.y-dy*trim}
            stroke="var(--lr-muted)" strokeWidth="1.5" markerEnd={'url(#' + id + ')'} />
        })}
        {cells.map(({ x, y, width, text }, i) => (
          <g key={i} transform={'translate(' + x + ' ' + y + ')'} className={mark.includes(i) ? 'lit' : ''}>
            <rect x={-width/2} y="-18" width={width} height="36" rx="10" />
            <text textAnchor="middle" y="5" fontSize={Math.min(16, (width-10) / (0.64*text.length))}>{text}</text>
          </g>
        ))}
      </svg>
      <div className="figure-caption">
        {steps.length > 1 && <div className="figure-nav">
          <button type="button" aria-label={t.figurePrev} disabled={!index} onClick={() => move(index-1)}>
            <ChevronLeft size={19} />
          </button>
          <span>{index+1} / {steps.length}</span>
          <button type="button" aria-label={t.figureNext} disabled={index===steps.length-1} onClick={() => move(index+1)}>
            <ChevronRight size={19} />
          </button>
        </div>}
        <div aria-live="polite" aria-atomic="true">{note}</div>
      </div>
      {steps.length > 1 && (
        <details className="figure-steps" onToggle={event => expand(event.currentTarget.open)}>
          <summary>{t.stepsLabel}</summary>
          {expanded && <ol>
            {steps.map((step, n) => (
              <li key={n}>
                <button type="button" aria-current={n === index ? 'step' : undefined} onClick={() => move(n)}>
                  <span>{String(n + 1).padStart(2, '0')}</span>{step.note}
                </button>
              </li>
            ))}
          </ol>}
        </details>
      )}
    </figure>
  )
}
