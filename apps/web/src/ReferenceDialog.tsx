import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpenText, Check, ChevronDown, Copy, Lightbulb, Search, Table2, X } from 'lucide-react'
import type { ReferenceEntry } from './api'
import { ru } from './learning.ru'
import { findEntries, type LanguageFilter } from './referenceSearch'

const t = ru.sheets
const isData = (r: ReferenceEntry) => r.language === 'SQL' && ['teams','scores'].includes(r.name)

function DataTable({ entry }: { entry: ReferenceEntry }) {
  const [head, ...rows] = entry.result.split('\n').map(row => row.split('|'))
  return <div className="ref-data-table">
    <table>
      <caption>{entry.name}</caption>
      <thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((row,i) => <tr key={i}>{row.map((v,j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
    </table>
    <p>{entry.meaning}</p>
  </div>
}

function ExcelTable({ data }: { data: string }) {
  const [message, setMessage] = useState('')
  const rows = data.split('\n').map(row => row.split('\t'))
  const table = useRef<HTMLTableElement>(null)
  async function copyTable() {
    try {
      await navigator.clipboard.writeText(data)
      setMessage(t.copied)
    } catch {
      if (table.current) window.getSelection()?.selectAllChildren(table.current)
      setMessage(t.manual)
    }
  }
  return <details className="ref-schema ref-excel">
    <summary><Table2 size={16} aria-hidden />{t.sampleTable} · A1:D6<ChevronDown size={16} aria-hidden /></summary>
    <div className="ref-data-table">
      <table ref={table}><tbody>
        {rows.map((row,i) => <tr key={i}>{row.map((value,j) =>
          i === 0 ? <th scope="col" key={j}>{value}</th> : <td key={j}>{value}</td>)}</tr>)}
      </tbody></table>
      <button type="button" onClick={copyTable} onBlur={() => setMessage('')}>
        <Copy size={15} aria-hidden /><span role="status">{message || t.copyData}</span>
      </button>
      <p>{t.pasteTable}</p><p>{t.locale}</p>
    </div>
  </details>
}

function Example({ entry, english, changeLanguage }: {
  entry: ReferenceEntry; english: boolean; changeLanguage: (english: boolean) => void
}) {
  const [message, setMessage] = useState('')
  const example = english && entry.english ? entry.english : entry.example
  const sample = useRef<HTMLElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(example)
      setMessage(t.copied)
    } catch {
      if (sample.current) window.getSelection()?.selectAllChildren(sample.current)
      setMessage(t.manual)
    }
  }
  return <div className="ref-detail">
    <div className="ref-example">
      <div>
        {entry.english ? <span className="ref-locale" role="group" aria-label={t.formulaLanguage}>
          <button type="button" aria-pressed={!english} onClick={() => changeLanguage(false)}>RU</button>
          <button type="button" aria-pressed={english} onClick={() => changeLanguage(true)}>EN</button>
        </span> : <span>{entry.language === 'Формулы' ? t.calculation : t.example}</span>}
        <button type="button" onClick={copy} aria-label={t.copy} title={t.copy} onBlur={() => setMessage('')}>
          <span role="status">{message}</span>
          {message === t.copied ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </div>
      <pre><code ref={sample}>{example}</code></pre>
    </div>
    {isData(entry) ? <DataTable entry={entry} /> : <div className="ref-output">
      <strong>{t.result}</strong><samp>{entry.result}</samp>
    </div>}
    {entry.tip && <p className="ref-tip"><Lightbulb size={17} aria-hidden />{entry.tip}</p>}
  </div>
}

function Entry({ entry, first, english, changeLanguage }: {
  entry: ReferenceEntry; first: boolean; english: boolean; changeLanguage: (english: boolean) => void
}) {
  const [expanded, setExpanded] = useState(first)
  return <article className="ref-card" data-lang={entry.language}>
    <button type="button" className="ref-row" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
      <span className="ref-name"><b>{entry.name}</b><small>{entry.language}</small></span>
      <code>{entry.syntax}</code>
      <span>{entry.meaning}</span>
      <ChevronDown size={17} aria-hidden />
    </button>
    {expanded && <Example entry={entry} english={english} changeLanguage={changeLanguage} />}
  </article>
}

export default function ReferenceDialog({ entries, languages, initial, close }: {
  entries: ReferenceEntry[]
  languages: ReferenceEntry['language'][]
  initial: LanguageFilter
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [language, setLanguage] = useState(initial)
  const [group, setGroup] = useState('')
  const [query, setQuery] = useState('')
  const [english, setEnglish] = useState(false)
  const dataset = entries.find(r => r.language === 'Excel' && r.dataset)?.dataset
  const groups = [...new Set(entries.filter(row => language === 'all' || row.language === language).map(row => row.group))]
  const filtered = findEntries(entries, language, group, query)
  if (language === 'SQL' && !group && !query.trim()) {
    filtered.sort((a, b) => Number(isData(a)) - Number(isData(b)))
  }
  const tables = entries.filter(isData)
  const context = language + ':' + group + ':' + query
  const others = query.trim() && (language !== 'all' || group) ? findEntries(entries, 'all', '', query).length - filtered.length : 0

  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    if (window.matchMedia('(pointer: fine)').matches) search.current?.focus()
    return () => el.close()
  }, [])

  useEffect(() => {
    dialog.current?.querySelector('.ref-tabs [aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [language])

  function select(lang: LanguageFilter) {
    setLanguage(lang)
    setGroup('')
  }
  function clear() {
    setQuery('')
    search.current?.focus()
  }
  return createPortal(
    <dialog ref={dialog} aria-labelledby="ref-title" className="ref-dialog"
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          close()
        }
      }}
      onCancel={e => { e.preventDefault(); close() }}
      onClick={e => { if (e.target === dialog.current) close() }}>
      <div className="ref-shell">
        <div className="ref-head">
          <span className="ref-logo"><BookOpenText size={23} aria-hidden /></span>
          <h2 id="ref-title">{t.title}</h2>
          <span className="ref-total" role="status">{t.count(filtered.length)}</span>
          <button type="button" className="icon-btn" aria-label={t.close} onClick={close}><X size={19} /></button>
        </div>
        <div className="ref-find">
          <Search aria-hidden size={18} />
          <input ref={search} type="search" placeholder={t.search} aria-label={t.search} value={query}
            onChange={e => { setQuery(e.target.value); setGroup('') }} />
          {query && <button type="button" aria-label={t.clear} onClick={clear}><X size={17}/></button>}
        </div>
        <div className="ref-tabs">
          {(['all', ...languages] as const).map(lang =>
            <button type="button" key={lang} data-lang={lang} aria-pressed={lang === language} onClick={() => select(lang)}>
              {lang !== 'all' && <span aria-hidden />}{lang === 'all' ? t.all : lang}
            </button>)}
        </div>
        <div className="ref-body">
          <nav className="ref-groups" key={language} aria-label={t.groups}>
            <strong>{t.groups}</strong>
            {['', ...groups].map(name => <button type="button" key={name} aria-pressed={group === name}
              onClick={() => setGroup(name)}>{name || t.allGroups}</button>)}
          </nav>
          <select aria-label={t.groups} className="ref-select" value={group} onChange={e => setGroup(e.target.value)}>
            <option value="">{t.allGroups}</option>
            {groups.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <div className="ref-results" key={context}>
            {dataset && (language === 'Excel' || (language === 'all' && (query || group) && filtered.some(r => r.language === 'Excel'))) &&
              <ExcelTable data={dataset} />}
            {language === 'SQL' && tables.length > 0 && <details className="ref-schema">
              <summary><Table2 size={16} aria-hidden />{t.tables}<small>{t.mysql}</small><ChevronDown size={16} aria-hidden /></summary>
              <div>{tables.map(row => <DataTable key={row.name} entry={row} />)}</div>
            </details>}
            {others > 0 && <button type="button" className="ref-other" onClick={() => select('all')}>
              {t.other} · {filtered.length + others}
            </button>}
            {!filtered.length && <div className="ref-empty">
              <p>{t.nothing}</p>
              <button type="button" onClick={() => { select('all'); clear() }}>{t.reset}</button>
            </div>}
            {filtered.map((entry, index) => <Entry key={entry.language + ':' + entry.name} entry={entry}
              first={index === 0} english={english} changeLanguage={setEnglish} />)}
          </div>
        </div>
      </div>
    </dialog>, document.body)
}
