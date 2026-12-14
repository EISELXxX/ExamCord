import { expect, it } from 'vitest'
import { Welcome } from './Journey'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { steps } from './coach'
import { blank, type State } from './api'

it('introduces the library for independent practice', () => {
  const html = renderToStaticMarkup(createElement(Welcome, { done: () => {} }))
  expect(html).toContain('Конспекты, учебники и тесты')
  expect(html).not.toContain('курсам')
})
it('suggests an accessible diagnostic gap only once', () => {
  const s = {
    ...blank,
    topics: [{ id: 3, title: 'Сети' }],
    user: {
      placement: { result: { rows: [{ topic: 3, correct: 0, total: 2 }] } },
    },
    evidence: [{ topic: 3, n: 10, percent: 20, error: null }],
  } as unknown as State
  expect(steps(s).filter((x) => x.to === '/lesson/3')).toHaveLength(1)
  expect(steps({ ...s, topics: [] })).toHaveLength(0)
})
