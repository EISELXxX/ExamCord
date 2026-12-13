import { lazy, Suspense } from 'react'

// A blank course should not download the parser, formula fonts or the math renderer.
const Markdown = lazy(async () => {
  const [{ default: Renderer }, { default: gfm }, { default: math }, { default: katex }] = await Promise.all([
    import('react-markdown'),
    import('remark-gfm'),
    import('remark-math'),
    import('rehype-katex'),
    import('katex/dist/katex.min.css'),
  ])
  return {
    default: function Rich({ text }: { text: string }) {
      return (
        <Renderer
          skipHtml
          remarkPlugins={[gfm, math]}
          rehypePlugins={[[katex, { trust: false, throwOnError: false }]]}
          components={{
            a: ({ href, children }) => (
              <a href={href} rel="noopener noreferrer" target="_blank">
                {children}
              </a>
            ),
            img: ({ src, alt }) =>
              typeof src === 'string' && /^\/(?![/\\])/.test(src) ? (
                <img src={src} alt={alt || ''} loading="lazy" />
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
          {text}
        </Renderer>
      )
    },
  }
})

export function Rich({ text }: { text: string }) {
  if (!text) return null
  const fallback = <span className="lr-plain">{text}</span>
  return (
    <div className="lr-rich">
      {/[#*$_\x60~\[\]|\n]/.test(text) ? (
        <Suspense fallback={fallback}>
          <Markdown text={text} />
        </Suspense>
      ) : (
        fallback
      )}
    </div>
  )
}
