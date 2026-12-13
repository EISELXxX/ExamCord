import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { diagramText, parseDiagram, StudyFigure } from './StudyFigure'

const diagram = {
  title: 'Путь',
  rows: [['A', 'B'], ['C']],
  links: [[0, 1], [1, 2]],
  steps: [{ mark: [0], note: 'Начало' }, { mark: [1, 2], note: 'Завершение' }],
}

it('renders an accessible diagram with navigation and text alternatives', () => {
  const html = renderToStaticMarkup(<StudyFigure source={JSON.stringify(diagram)} />)
  expect(html).toContain('A → B. B → C')
  expect(html).toContain('aria-live="polite"')
  expect(html).toContain('Начало')
  expect(html).not.toContain('Завершение')
  expect(html.match(/<button/g)).toHaveLength(2)
})

it('uses the captions in place of coordinates while loading a lesson', () => {
  const block = '~~~orbit\n' + JSON.stringify(diagram) + '\n~~~'
  const code = '~~~python\nprint(3)\n~~~'
  expect(diagramText(block + '\n' + code + '\n' + block)).toBe(
    'Путь\nНачало\nЗавершение\n' + code + '\nПуть\nНачало\nЗавершение',
  )
})

it('rejects missing cells, oversized layouts, self-links and corrupted steps', () => {
  expect(parseDiagram('not JSON')).toBeNull()
  for (const patch of [
    { rows: [[]] }, { rows: [['a','b','c','d','e']] }, { rows: [['x'.repeat(50)]] },
    { links: [[0, 0]] }, { links: [[1, 3]] }, { steps: [] },
    { steps: [{ mark: [-1], note: 'Ошибка' }] }, { steps: [null] },
  ]) {
    expect(parseDiagram(JSON.stringify({ ...diagram, ...patch }))).toBeNull()
  }
})

it('treats authored labels as text, never as markup', () => {
  const source = JSON.stringify({ ...diagram, title: '<b>Test</b>' })
  const html = renderToStaticMarkup(<StudyFigure source={source} />)
  expect(html).toContain('&lt;b&gt;Test&lt;/b&gt;')
})

it('allows geometry with labels and rejects arbitrary markup in a path', () => {
  const sketch = (path: string) => JSON.stringify({
    rows: [], links: [], title: 'Линия', sketch: [{ path, at: [120, 80], label: 'A' }],
    steps: [{ mark: [0], note: 'Отрезок' }],
  })
  expect(parseDiagram(sketch('M10 20 L40 80'))).not.toBeNull()
  expect(parseDiagram(sketch('M0 0" onload="'))).toBeNull()
})
