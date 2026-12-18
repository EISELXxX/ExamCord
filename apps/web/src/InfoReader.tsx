import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowRight, ArrowUp, BookOpen, ChevronRight, Clock3, Focus, ListTree, Search, X } from "lucide-react";
import { ru as t } from "./learning.ru";
import type { Topic } from "./api";
import { Rich } from "./Rich";
import "./info-reader.css";

const copy = t.reader;
const normalize = (s: string) => s.toLowerCase().replaceAll("ё", "е");

export function readerSections(body: string) {
  // Ignore headings in code examples. Keep a relative heading index within each chapter.
  const prose = body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "");
  return prose.split(/^## /m).slice(1).map((part, index) => ({
    index,
    title: part.split("\n", 1)[0].trim(),
    headings: Array.from(part.matchAll(/^### (.+)$/gm), m => m[1].replaceAll("`", "")),
    recap: part.match(/^> \*\*Главное\.\*\* (.+)$/m)?.[1],
  }));
}

type Section = ReturnType<typeof readerSections>[number];
type Destination = {chapter: number; heading?: number};

function focusOn(node: HTMLElement) {
  node.tabIndex = -1;
  node.focus({ preventScroll: true });
  node.scrollIntoView({block: "start"});
}

function Outline({ sections, selected, onGo, current }: {
  sections: Section[];
  selected: number;
  current: number;
  onGo: (dest: Destination, filter: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const q = normalize(query.trim());
  const results = sections.map(({title, headings, index}) => {
    const match = normalize(title).includes(q);
    const links = headings.map((name, i) => ({name, i})).filter(h => match || normalize(h.name).includes(q));
    return {title, index, links};
  }).filter(s => normalize(s.title).includes(q) || s.links.length);
  function go(chapter: number, heading?: number, filter = false) {
    dialog.current?.close();
    onGo({chapter, heading}, filter);
  }
  return <>
    <button type="button" className="ir-contents" aria-haspopup="dialog" aria-label={t.outline}
      onClick={() => {
        dialog.current?.showModal();
        search.current?.focus();
      }}>
      <ListTree size={18} aria-hidden />
      <span>{current < 0 ? t.outline : sections[current].title}</span>
      <ChevronRight size={15} aria-hidden />
    </button>
    <dialog className="ir-dialog" ref={dialog} aria-labelledby={id}
      onClose={() => setQuery("")}
      onClick={e => { if(e.target === dialog.current) dialog.current.close(); }}>
      <div>
        <div className="ir-title">
          <h2 id={id}>{t.outline}</h2>
          <button className="icon-btn" type="button" aria-label={copy.close} onClick={() => dialog.current?.close()}><X size={18} /></button>
        </div>
        <label className="ir-search">
          <Search size={18} aria-hidden />
          <input type="search" ref={search} value={query} aria-label={copy.find} placeholder={copy.find}
            onChange={e => setQuery(e.target.value)} />
        </label>
        {selected >= 0 && <button type="button" className="ir-all" onClick={() => go(selected)}>
          <BookOpen size={16} aria-hidden />{copy.all}
        </button>}
        <div className="ir-results" key={q}>
          {!results.length && <p role="status">{copy.none}</p>}
          {results.map(({title, index, links}) => (
            <div className="ir-group" key={index}>
              <div>
                <button type="button" aria-current={index === current ? "location" : undefined}
                  onClick={() => go(index, undefined, selected === index)}>{(index + 1) + ". " + title}</button>
                {selected !== index && <button type="button" title={copy.focus}
                  aria-label={copy.focus + " · " + title} onClick={() => go(index, undefined, true)}>
                  <Focus size={17} aria-hidden />{copy.separate}
                </button>}
              </div>
              {links.map(({name, i}) => <button type="button" key={i} onClick={() => go(index, i, selected === index)}>{name}</button>)}
            </div>
          ))}
        </div>
      </div>
    </dialog>
  </>;
}

// Keep scroll updates separate from the Markdown tree, including the state of open solutions.
function ReadingBar({sections, selected, minutes, brief, toggle, large, resize, onGo}: {
  sections: Section[]; selected: number; minutes: number; brief: boolean; toggle?: (chapter: number) => void;
  large: boolean; resize: () => void; onGo: (dest: Destination, filter: boolean) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const progress = useRef<HTMLProgressElement>(null);
  const [active, setActive] = useState(-1);
  useEffect(() => {
    const controls = bar.current!;
    const article = controls.closest("article")!;
    const content = article.querySelector<HTMLElement>(brief ? ".ir-recaps" : ":scope > .lr-rich")!;
    let headings: HTMLElement[] = [];
    let frame = 0;
    function measure() {
      frame = 0;
      const {top, height} = content.getBoundingClientRect();
      const rect = controls.getBoundingClientRect();
      const edge = rect.bottom + 35;
      const visible = rect.top <= 1;
      const index = headings.filter(h => h.getBoundingClientRect().top <= edge).length - 1;
      setActive(visible ? (selected < 0 ? Math.max(0, index) : selected) : -1);
      if (progress.current) {
        progress.current.value = Math.max(0, Math.min(1, (edge - top) / Math.max(1, height - window.innerHeight + edge + 85)));
      }
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(measure);
    }
    const observer = new ResizeObserver(() => {
      headings = Array.from(content.querySelectorAll(brief ? ".ir-recap" : ":scope > h2"));
      schedule();
    });
    observer.observe(content);
    window.addEventListener("scroll", schedule, {passive:true});
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [brief, selected]);
  return <div ref={bar} className="ir-bar" data-large={large} data-brief={brief}>
    <Outline sections={sections} selected={selected} current={active < 0 ? selected : active} onGo={onGo}/>
    {active === -1 ?
      <span className="ir-time"><Clock3 size={14} aria-hidden />{copy.minutes(minutes)}</span> :
      <button type="button" className="ir-top" title={copy.up} aria-label={copy.up}
        onClick={() => focusOn(bar.current!.closest("article")!.querySelector("h1")!)}>
        {active + 1}/{sections.length}<ArrowUp size={15} aria-hidden />
      </button>}
    {toggle && <button type="button" aria-pressed={brief} onClick={() => toggle(Math.max(0, selected, active))}>{copy.brief}</button>}
    <button type="button" aria-label={copy.larger} title={copy.larger} aria-pressed={large} onClick={resize}>Аа</button>
    <progress max={1} ref={progress} aria-label={copy.position} />
  </div>;
}

export function InfoReader({topic, chapters, selected, choose, text, minutes}: {
  topic: Topic; chapters: string[]; selected: number; choose: (chapter: string) => void; text: string; minutes: number;
}) {
  const sections = useMemo(() => readerSections(topic.body), [topic.body]);
  const [brief, setBrief] = useState(false);
  const [large, setLarge] = useState(false);
  const [jump, setJump] = useState<Destination>();
  const start = useRef<HTMLSpanElement>(null);
  // Preserve open answers, table layout and diagram steps when changing the reading controls.
  const lesson = useMemo(() => <Rich reader text={text} start={Math.max(0, selected)} credits={topic.imageCredits} />,
    [text, selected, topic.imageCredits]);
  const visible = sections.filter(s => selected < 0 || s.index === selected);
  const canReview = visible.every(s => s.recap);
  function open(dest: Destination, filter: boolean) {
    choose(filter ? chapters[dest.chapter] : "");
    setBrief(false);
    setJump(dest);
  }
  useEffect(() => {
    if (!jump) return;
    const article = start.current!.closest("article")!;
    const content = article.querySelector(brief ? ".ir-recaps" : ":scope > .lr-rich")!;
    function move() {
      const headings = content.querySelectorAll<HTMLElement>(brief ? ".ir-recap" : ":scope > h2,:scope > h3");
      let chapter = selected < 0 ? -1 : selected - 1;
      let sub = -1;
      for (const h of headings) {
        if (h.tagName !== "H3") { chapter++; sub = -1; } else sub++;
        if (chapter === jump!.chapter && sub === (jump!.heading ?? -1)) {
          focusOn(h);
          setJump(undefined);
          return true;
        }
      }
      return false;
    }
    if (move()) return;
    // The Markdown renderer is lazy on a cold load.
    const observer = new MutationObserver(() => { if (move()) observer.disconnect(); });
    observer.observe(content, {childList:true});
    return () => observer.disconnect();
  }, [jump, selected, brief]);

  return <>
    <span hidden ref={start} />
    <ReadingBar sections={sections} selected={selected} minutes={minutes} brief={brief}
      large={large} resize={() => setLarge(!large)} onGo={open}
      toggle={canReview ? chapter => {
        setBrief(!brief);
        setJump({chapter});
      } : undefined}
    />
    {brief && <div className="ir-recaps">
      {visible.map(({index,title,recap}) => <section className="ir-recap" key={index}>
        <h2><span>{String(index+1).padStart(2,"0")}</span>{title}</h2>
        <Rich text={recap!} />
        <button type="button" onClick={() => open({chapter:index}, selected >= 0)}>
          {copy.full}<ArrowRight size={15} aria-hidden />
        </button>
      </section>)}
    </div>}
    {lesson}
  </>;
}
