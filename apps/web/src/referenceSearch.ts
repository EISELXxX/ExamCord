import type { ReferenceEntry } from './api'

export type LanguageFilter = ReferenceEntry['language'] | 'all'
function clean(s: string) {
  return s.toLowerCase().replaceAll('ё', 'е').replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim()
}
export function findEntries(rows: ReferenceEntry[], language: LanguageFilter, group: string, query: string) {
  const term = clean(query).replace(/^=(?=\p{L})/u, '').replace(/\(\)?$/, '').replace(/^(?:str|s)\./, '')
  const matches = rows.filter(r => (language === 'all' || r.language === language) && (!group || r.group === group))
  if (!term) return matches
  function rank(row: ReferenceEntry) {
    const name = clean(row.name)
    if (name === term || (row.language === 'Excel' && name.split(' / ').includes(term))) return 0
    if (name.startsWith(term) || name.endsWith('.' + term)) return 1
    if (name.includes(term) || clean(row.syntax).includes(term)) return 2
    if (clean([row.language, row.meaning, row.group, row.example, row.english, row.tip].join(' ')).includes(term)) return 3
    return 4
  }
  return matches.map(row => ({row, score:rank(row)})).filter(x => x.score < 4)
    .sort((a,b) => a.score - b.score).map(x => x.row)
}
