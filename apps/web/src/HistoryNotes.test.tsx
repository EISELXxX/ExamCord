import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it } from 'vitest'
import { type Topic, blank } from './api'
import { HistoryBlock, HistoryPeriods, periodPath } from './HistoryNotes'
import { LessonPage } from './Learning'
import { historyExcerpt, historyNotesOnly, matchTopic } from './logic'

const topic: Topic = {
  id: 11,
  code: 'test-history',
  subject: 'kazakhstan-history',
  section: 'Средние века',
  title: 'Встреча послов',
  description: '',
  body: '## Дороги\n\nШёлк и караваны.\n\n![Мозаика](/api/v1/media/11/abcde/)\n\n' +
    '```history\ntime|События\n568 год|Византия\n603–704|Каганат\n```',
  cards: [],
  quizCount: 0,
  testCount: 0,
  imageCredits: [{ image: '/api/v1/media/11/abcde/', author: 'Музей', license: 'CC0' }],
}

it('finds dates, terms and captions without matching URLs, digests or block labels', () => {
  for (const query of ['568', 'Шелк', 'МОЗАИКА', '603-704', 'византия']) expect(matchTopic(topic, query)).toBe(true)
  expect(historyExcerpt(topic, 'виза')?.match).toBe('Виза')
  for (const query of ['abcde', 'time', 'history', 'media']) expect(matchTopic(topic, query)).toBe(false)
  expect(matchTopic({ ...topic, subject: 'informatics' }, 'Византия')).toBe(false)
})

it('only changes the reading experience for history without practice', () => {
  expect(historyNotesOnly([topic])).toBe(true)
  expect(historyNotesOnly([])).toBe(false)
  expect(historyNotesOnly([{ ...topic, testCount: 3 }])).toBe(false)
  expect(historyNotesOnly([{ ...topic, subject: 'informatics' }])).toBe(false)
  const second = { ...topic, id: 12, section: 'Ханства', title: 'Степные города', imageCredits: [] }
  const state = { ...blank, topics: [topic, second], read: [11] }
  const noop = () => {}
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={['/lesson/11']}>
      <Routes>
        <Route path="/lesson/:id" element={<LessonPage state={state} login={noop} toast={noop} update={noop} refresh={async () => {}} />} />
      </Routes>
    </MemoryRouter>,
  )
  expect(html).toContain('/lesson/12')
  expect(html).toContain('Источники иллюстраций')
  expect(html).toContain('Музей')
  expect(html).not.toContain('Квизы')
  expect(html).not.toContain('/play/')
  expect(html).not.toContain('/cards/')
  const nav = renderToStaticMarkup(<MemoryRouter><HistoryPeriods state={state} /></MemoryRouter>)
  expect(nav).toContain(periodPath(topic.section))
  expect(nav).toContain('Прочитано 1 из 1')
  expect(nav).toContain('Прочитано 0 из 1')
})

it('preserves every timeline step, escapes text and falls back if the data is incomplete', () => {
  for (const type of ['time', 'flow', 'cards']) {
    const html = renderToStaticMarkup(
      <HistoryBlock source={type + '|Путь\nДо|Степь\nПосле|<город>\n'} fallback="резерв" />,
    )
    expect(html).toContain('Степь')
    expect(html).toContain('&lt;город&gt;')
    expect(html).not.toContain('резерв')
  }
  expect(renderToStaticMarkup(<HistoryBlock source="time|Ханы\nIII" fallback="резерв" />)).toContain('резерв')
})
