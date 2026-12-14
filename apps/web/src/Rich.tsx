import { describesCellAnchors, spreadsheetText } from "./spreadsheetText";
import { BoardLab, RadixLab, LessonParagraph } from "./LessonLab";
import { lazy, Suspense } from "react";
import { diagramText, StudyFigure } from "./StudyFigure";
import { ru as t } from "./learning.ru";
import { ListTree, ChevronDown } from "lucide-react";

type RichProps = { text: string; chapters?: string[]; start?: number };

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
    default: function Rich({ text, chapters, start }: RichProps) {
      const subsections =
        start !== undefined && !chapters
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
              p: LessonParagraph,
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
                  if (lang === "orbit-board") return <BoardLab />;
                  if (lang === "orbit-radix") return <RadixLab />;
                  if (["python", "sql", "html", "css"].includes(lang))
                    return (
                      <div className="learn-code">
                        <div>{lang}</div>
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
                  <img src={src} alt={alt || ""} loading="lazy" />
                ) : (
                  <span>{alt}</span>
                ),
              table: ({ children }) => (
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

export function Rich({ text, chapters, start }: RichProps) {
  if (!text) return null;
  const fallback = <span className="lr-plain">{diagramText(text)}</span>;
  return (
    <div
      className="lr-rich"
      style={start ? { counterReset: "chapter " + start } : undefined}
    >
      {/[#*$_\x60~\[\]|\n]/.test(text) ? (
        <Suspense fallback={fallback}>
          <Markdown text={text} chapters={chapters} start={start} />
        </Suspense>
      ) : (
        fallback
      )}
    </div>
  );
}
