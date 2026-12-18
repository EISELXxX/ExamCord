import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import type { ReferenceEntry, Topic } from './api'
import { ReferenceLauncher } from './InfoReference'
import { findEntries } from './referenceSearch'

const base = { group:'Строки', syntax:'sep.join(items)', meaning:'Склеивает строки', example:'"-".join(["a", "b"])', result:'a-b' }
const entries: ReferenceEntry[] = [
  { ...base, language:'Python', name:'join' },
  { ...base, language:'SQL', name:'LEFT JOIN', group:'Связи', syntax:'LEFT [OUTER] JOIN' },
  { ...base, language:'SQL', name:'JOIN', group:'Связи', syntax:'INNER JOIN' },
]
it('finds functions despite case and parentheses, and prioritizes exact names', () => {
  expect(findEntries(entries, 'all', '', ' JOIN() ').map(r => r.name)).toEqual(['join','JOIN','LEFT JOIN'])
  expect(findEntries(entries, 'Python', '', 'str.join()')).toEqual([entries[0]])
  expect(findEntries(entries, 'SQL', 'Связи', 'left outer join')).toEqual([entries[1]])
  expect(findEntries(entries, 'Python', 'Связи', 'join')).toEqual([])
  expect(findEntries(entries, 'Python', '', 'склеивает')).toEqual([entries[0]])
  expect(findEntries(entries, 'all', '', 'ничего')).toEqual([])
})
it('looks up Russian and English Excel names, including partial formula input', () => {
  const rows: ReferenceEntry[] = ['СЧЁТЕСЛИ / COUNTIF', 'СЧЁТ / COUNT'].map(name => ({ ...base, name, language:'Excel' }))
  for (const query of ['счет', '=COUNT()', '=СЧЁТ(', 'count']) {
    expect(findEntries(rows, 'Excel', '', query)[0]).toEqual(rows[1])
  }
})

it('hides the launcher outside informatics and for earlier releases', () => {
  function render(subject: string, references?: ReferenceEntry[]) {
    const topics = [{subject, references}] as Topic[]
    return renderToStaticMarkup(<MemoryRouter><ReferenceLauncher topics={topics} /></MemoryRouter>)
  }
  expect(render('informatics', entries)).toContain('Шпаргалки')
  expect(render('informatics')).toBe('')
  expect(render('kazakhstan-history',entries)).toBe('')
})
