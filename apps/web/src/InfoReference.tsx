import { lazy, Suspense, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BookOpenText, ChevronRight, LoaderCircle } from 'lucide-react'
import type { ReferenceEntry, Topic } from './api'
import { ru } from './learning.ru'
import './info-reference.css'

const Shelf = lazy(() => import('./ReferenceDialog'))
const t = ru.sheets
type Language = ReferenceEntry['language']
const order: Language[] = ['Python', 'SQL', 'Excel', 'Формулы', 'HTML', 'CSS', 'JavaScript', 'PHP']
const slug = (lang: Language) => lang === 'Формулы' ? 'formulas' : lang.toLowerCase()
const defaults: Record<string, Language> = {
  'digital-objects': 'Excel', 'computer-devices': 'Формулы', 'information-encoding': 'Формулы',
  'networks-security': 'Формулы', 'number-systems': 'Формулы', logic: 'Формулы',
  'hardware-software': 'Формулы', 'technology-trends': 'Формулы',
  python: 'Python', algorithms: 'Python', 'database-queries': 'SQL',
  'relational-data': 'SQL', 'web-design': 'HTML',
}

export function ReferenceLauncher({ topics, current }: { topics: Topic[]; current?: string }) {
  const [params, setParams] = useSearchParams()
  const entries = useMemo(() => topics.flatMap(topic =>
    topic.subject === 'informatics' ? topic.references ?? [] : []), [topics])
  const languages = order.filter(lang => entries.some(row => row.language === lang))
  const linked = !current && params.get('sheet')
  const [open, setOpen] = useState<Language | 'all' | null>(null)
  const initial = open ?? (linked && (languages.find(lang => slug(lang) === linked.toLowerCase()) || (linked === 'all' && 'all')))
  if (!entries.length) return null

  function close() {
    setOpen(null)
    if (linked) {
      const next = new URLSearchParams(params)
      next.delete('sheet')
      setParams(next, { replace: true, preventScrollReset: true })
    }
  }

  return <>
    {current ? (
      <button type="button" className="ref-trigger" aria-haspopup="dialog"
        onClick={() => setOpen(languages.find(lang => lang === defaults[current]) ?? 'all')}>
        <BookOpenText size={17} aria-hidden />{t.title}
      </button>
    ) : (
      <section className="ref-launch panel">
        <button type="button" className="ref-open" aria-haspopup="dialog" onClick={() => setOpen('all')}>
          <span className="ref-logo"><BookOpenText size={23} aria-hidden /></span>
          <span>{t.title}<small>{t.subtitle} · {t.count(entries.length)}</small></span>
          <ChevronRight size={16} aria-hidden />
        </button>
        <div className="ref-links">
          {languages.map(lang => <button key={lang} type="button" aria-haspopup="dialog"
            data-lang={lang} onClick={() => setOpen(lang)}>
            <span aria-hidden />{lang}
          </button>)}
        </div>
      </section>
    )}
    {initial && <Suspense fallback={<LoaderCircle className="lr-spin" aria-label={t.title} />}>
      <Shelf entries={entries} languages={languages} initial={initial} close={close} />
    </Suspense>}
  </>
}
