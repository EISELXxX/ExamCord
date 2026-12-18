import { describesCellAnchors, spreadsheetText } from "./spreadsheetText";
import { BoardLab, RadixLab, LessonParagraph } from "./LessonLab";
import { createPortal } from "react-dom";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { diagramText, StudyFigure } from "./StudyFigure";
import { ru as t } from "./learning.ru";
import { ListTree, ChevronDown, Maximize2, Check, Copy, Rows3, Table2 } from "lucide-react";
import type { Topic } from "./api";
import { HistoryBlock } from "./HistoryNotes";

type RichProps = {
  text: string;
  reader?: boolean;
  chapters?: string[];
  start?: number;
  solution?: boolean;
  credits?: Topic["imageCredits"];
};

function CopyCode({ source }: { source: string }) {
  const [status, setStatus] = useState<"copy" | "copied" | "manual">("copy");
  return (
    <button
      type="button"
      className="info-copy"
      title={t.reader[status]}
      aria-label={t.reader[status]}
      onBlur={() => setStatus("copy")}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(source.trimEnd());
          setStatus("copied");
        } catch {
          setStatus("manual");
        }
      }}
    >
      {status === "copied" ? <Check size={16} /> : <Copy size={16} />}
      <span role="status">{status !== "copy" && t.reader[status]}</span>
    </button>
  );
}

function ReaderTable({ children }: { children?: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const viewport = frame.current!;
    const table = viewport.querySelector("table")!;
    const labels = Array.from(table.querySelectorAll("thead th"), th => th.textContent);
    if (!table.tBodies.length || !labels.length || labels.some(label => !label?.trim())) return;
    if (stacked) {
      viewport.scrollLeft = 0;
      for (const row of table.tBodies[0].rows) {
        for (const cell of row.cells) cell.dataset.label = labels[cell.cellIndex] ?? "";
      }
      return;
    }
    const observer = new ResizeObserver(() => setWide(viewport.scrollWidth > viewport.clientWidth + 1));
    observer.observe(viewport);
    observer.observe(table);
    return () => observer.disconnect();
  }, [stacked, children]);
  return (
    <div className="ir-grid" data-rows={stacked}>
      {(wide || stacked) && (
        <div className="ir-table-options">
          <span>{!stacked && t.reader.swipe}</span>
          <button type="button" onClick={() => setStacked(!stacked)}>
            {stacked ? <Table2 size={15} aria-hidden /> : <Rows3 size={15} aria-hidden />}
            {stacked ? t.reader.columns : t.reader.rows}
          </button>
        </div>
      )}
      <div className="lr-table" ref={frame} tabIndex={wide && !stacked ? 0 : undefined}>
        <table>{children}</table>
      </div>
    </div>
  );
}

function StudyImage({ src, alt, credit }: {
  src: string;
  alt: string;
  credit?: NonNullable<Topic["imageCredits"]>[number];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [large, setLarge] = useState(false);
  const [open, setOpen] = useState(false);
  return <>
    <span className="study-plate" data-kind={credit?.kind}>
      <button type="button" className="study-thumbnail" aria-label={t.enlargeImage + " · " + alt}
        onClick={() => { setLarge(false); setOpen(true); dialog.current?.showModal() }}>
        <img src={src} width={credit?.width} height={credit?.height} alt={alt} loading="lazy" />
        <span><Maximize2 size={16} aria-hidden />{t.zoomIn}</span>
      </button>
      {credit && alt && <span className="study-caption">
        <b>{credit.kind === "map" ? t.showMap : credit.kind === "drawing" ? t.showDiagram : t.showPhoto}</b>
        {alt}
      </span>}
    </span>
    {typeof document !== "undefined" && createPortal(
      <dialog className="study-zoom" ref={dialog} aria-label={alt || t.enlargeImage}
        onClose={() => setOpen(false)} onClick={e => { if(e.target===dialog.current) dialog.current.close() }}>
        {open && <>
          <div className="study-tools">
            <button type="button" className="btn" aria-pressed={large} onClick={() => setLarge(!large)}>{large ? t.zoomFit : t.zoomIn}</button>
            <button type="button" className="btn primary" aria-label={t.closeImage} onClick={() => dialog.current?.close()}>{t.dismiss}</button>
          </div>
          <div className="study-scroll" data-large={large}><img src={src} alt={alt} /></div>
          {credit && <p className="study-legend">{alt}</p>}
        </>}
      </dialog>, document.body
    )}
  </>
}

function Contents({
  chapters,
  sections = false,
}: {
  chapters: string[];
  sections?: boolean;
}) {
  return (
    <details className="lesson-outline">
      <summary>
        <ListTree size={18} aria-hidden />
        {t.outline}
        <span>
          {sections ? t.sections(chapters.length) : t.chapters(chapters.length)}
        </span>
        <ChevronDown size={16} aria-hidden />
      </summary>
      {chapters.map((chapter, i) => (
        <button
          key={i}
          type="button"
          onClick={(e) => {
            const menu = e.currentTarget.closest("details");
            if (!menu?.parentElement) return;
            const heading = menu.parentElement.querySelectorAll(
              sections ? "h3" : "h2",
            )[i];
            if (!heading) return;
            menu.open = false;
            heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
            heading.scrollIntoView({ block: "start" });
          }}
        >
          <span>{String(i + 1).padStart(2, "0")}</span>
          {sections ? chapter.replace(/[\x60*_]/g, "") : chapter}
        </button>
      ))}
    </details>
  );
}

// A blank course should not download the parser, formula fonts or the math renderer.
const Markdown = lazy(async () => {
  const [
    { default: Renderer },
    { default: gfm },
    { default: math },
    { default: katex },
  ] = await Promise.all([
    import("react-markdown"),
    import("remark-gfm"),
    import("remark-math"),
    import("rehype-katex"),
    import("katex/dist/katex.min.css"),
  ]);
  return {
    default: function Rich({ text, chapters, start, solution, credits, reader }: RichProps) {
      const subsections =
        !reader && start !== undefined && !chapters
          ? Array.from(text.matchAll(/^### (.+)$/gm), (match) => match[1])
          : [];
      return (
        <>
          {chapters && chapters.length > 1 && <Contents chapters={chapters} />}
          {subsections.length >= 3 && (
            <Contents chapters={subsections} sections />
          )}
          <Renderer
            skipHtml
            remarkPlugins={[
              gfm,
              [math, { singleDollarTextMath: !describesCellAnchors(text) }],
            ]}
            rehypePlugins={[[katex, { trust: false, throwOnError: false }]]}
            components={{
              p: solution ? "p" : LessonParagraph,
              pre: ({ node, children }) => {
                const code = node?.children[0];
                if (
                  code?.type === "element" &&
                  code.tagName === "code" &&
                  Array.isArray(code.properties.className) &&
                  code.properties.className.includes("language-orbit") &&
                  code.children[0]?.type === "text"
                ) {
                  return <StudyFigure source={code.children[0].value} />;
                }
                if (
                  code?.type === "element" &&
                  code.tagName === "code" &&
                  Array.isArray(code.properties.className)
                ) {
                  const lang = String(code.properties.className[0]).replace(
                    /^language-/,
                    "",
                  );
                  if (lang === "history" && code.children[0]?.type === "text")
                    return <HistoryBlock source={code.children[0].value} fallback={children} />;
                  if (lang === "orbit-board") return <BoardLab />;
                  if (lang === "orbit-radix") return <RadixLab />;
                  if (["python", "sql", "html", "css"].includes(lang) || (reader && lang === "javascript"))
                    return (
                      <div className="learn-code">
                        <div>
                          {lang}
                          {reader && code.children[0]?.type === "text" && (
                            <CopyCode source={code.children[0].value} />
                          )}
                        </div>
                        <pre>{children}</pre>
                      </div>
                    );
                }
                return <pre>{children}</pre>;
              },
              a: ({ href, children }) => (
                <a href={href} rel="noopener noreferrer" target="_blank">
                  {children}
                </a>
              ),
              img: ({ src, alt }) =>
                typeof src === "string" && /^\/(?![/\\])/.test(src) ? (
                  src.startsWith("/api/v1/media/") ? <StudyImage src={src} alt={alt || ""} credit={credits?.find(c => c.image === src)} /> :
                    <img src={src} alt={alt || ""} loading="lazy" />
                ) : (
                  <span>{alt}</span>
                ),
              table: reader ? ReaderTable : ({ children }) => (
                <div className="lr-table">
                  <table>{children}</table>
                </div>
              ),
            }}
          >
            {spreadsheetText(text)}
          </Renderer>
        </>
      );
    },
  };
});

export function Rich({ text, chapters, start, solution, credits, reader }: RichProps) {
  if (!text) return null;
  const fallback = credits?.length ? <div className="history-placeholder" aria-busy="true" /> :
    <span className="lr-plain">{diagramText(text)}</span>;
  return (
    <div
      className="lr-rich"
      style={start ? { counterReset: "chapter " + start } : undefined}
    >
      {/[#*$_\x60~\[\]|\n]/.test(text) ? (
        <Suspense fallback={fallback}>
          <Markdown reader={reader} solution={solution} text={text} chapters={chapters} start={start} credits={credits} />
        </Suspense>
      ) : (
        fallback
      )}
    </div>
  );
}
