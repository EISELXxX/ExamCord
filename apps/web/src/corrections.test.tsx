import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it } from 'vitest'
import { blank, type Result } from './api'
import { ResultPage } from './Learning'

const noop = () => {}
function report(corrected: boolean) {
  const result: Result = {
    id: 1,
    mode: 'test',
    title: 'Test',
    topicId: null,
    subject: 'informatics',
    finishedAt: '2026-12-12T14:00:00Z',
    seconds: 18,
    score: 1,
    maxScore: 1,
    ...(corrected ? { originalScore: 0 } : {}),
    items: [
      {
        id: 14,
        kind: 'single',
        text: 'Q',
        context: '',
        options: [{ id: 'B', text: 'B' }],
        correct: ['B'],
        answer: ['B'],
        explanation: 'Explanation',
        score: 1,
        maxScore: 1,
        ...(corrected ? { originalScore: 0 } : {}),
      },
    ],
  }
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/results/1']}>
      <Routes>
        <Route
          path="/results/:id"
          element={
            <ResultPage
              state={{ ...blank, history: [result] }}
              login={noop}
              update={noop}
              refresh={async () => {}}
              toast={noop}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

it('labels adjusted results even when the original score was zero', () => {
  expect(report(true)).toContain('Первоначальный результат')
  expect(report(true)).toContain('Исправлен ключ')
  expect(report(false)).not.toContain('Первоначальный результат')
})
