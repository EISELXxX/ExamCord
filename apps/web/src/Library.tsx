import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Search,
  Minus,
  Plus,
  List,
} from "lucide-react";
import "./library.css";

type Book = {
  id: number;
  grade: number;
  year: number;
  author: string;
  pages: number;
  contents: number;
  toc: { title: string; page: number; rank: number }[];
};
const base = "/api/v1/books/";
const labels = ["Дополнительно", "Полезная база", "В приоритете"];
const norm = (s: string) => s.toLowerCase().replaceAll("ё", "е").trim();
function SearchBox({
  value,
  set,
  hint,
}: {
  value: string;
  set: (q: string) => void;
  hint: string;
}) {
  return (
    <label className="lib-search">
      <Search size={17} />
      <input
        type="search"
        aria-label={hint}
        placeholder={hint}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
export function Library() {
  const { id } = useParams();
  const [books, set] = useState<Book[]>([]);
  const [error, fail] = useState(false);
  const [params, update] = useSearchParams();
  const grade = Number(params.get("grade")) || 0;
  const query = params.get("q") || "";
  function filter(k: string, v: string) {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    update(next, { replace: true });
  }
  useEffect(() => {
    const c = new AbortController();
    fetch(base, { signal: c.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((data) => set(data.books))
      .catch(() => {
        if (!c.signal.aborted) fail(true);
      });
    return () => c.abort();
  }, []);
  if (error)
    return (
      <p role="alert">
        Не удалось открыть библиотеку. Проверь подключение и доступ к
        информатике.{" "}
        <button onClick={() => location.reload()}>Повторить</button>
      </p>
    );
  if (!books.length) return <p role="status">Открываем библиотеку…</p>;
  const book = books.find((b) => b.id === Number(id));
  const back = new URLSearchParams(params);
  back.delete("page");
  if (id)
    return book ? (
      <Reader key={id} book={book} back={"/books?" + back} />
    ) : (
      <Link to="/books">Книга не найдена · К каталогу</Link>
    );
  const groups = Array.from(new Set(books.map((b) => b.grade)));
  const q = norm(query);
  const filtered = books.filter(
    (b) =>
      (!grade || b.grade === grade) &&
      (norm(b.author + " " + b.year).includes(q) ||
        b.toc.some((t) => norm(t.title).includes(q))),
  );
  return (
    <div className="lib">
      <div className="lib-head">
        <strong>
          Информатика · {filtered.length} из {books.length}
        </strong>
        <SearchBox
          hint="Автор, год или тема"
          value={query}
          set={(v) => filter("q", v)}
        />
      </div>
      <div className="lib-tabs">
        {[0, ...groups].map((g) => (
          <button
            key={g}
            aria-pressed={grade === g}
            onClick={() => filter("grade", g ? String(g) : "")}
          >
            {g ? g + " класс" : "Все классы"}
          </button>
        ))}
      </div>
      {!filtered.length && (
        <p>Совпадений нет. Попробуй другую тему или выбери все классы.</p>
      )}
      {groups.map((g) => {
        const list = filtered.filter((b) => b.grade === g);
        return list.length ? (
          <section key={g}>
            <h2>{g} класс</h2>
            <div className="shelf">
              {list.map((b) => {
                const match = q
                  ? b.toc.find((t) => norm(t.title).includes(q))
                  : undefined;
                const link = new URLSearchParams(params);
                if (match) link.set("page", String(match.page));
                return (
                  <Link key={b.id} to={"/books/" + b.id + "?" + link}>
                    <div>
                      <img
                        loading="lazy"
                        src={base + b.id + "/1/?cover=1"}
                        alt={"Информатика, " + g + " класс"}
                      />
                    </div>
                    <strong>{b.author}</strong>
                    <small>
                      {b.year} · {b.pages} стр.
                    </small>
                    {match && (
                      <span>
                        {match.title} · с. {match.page}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        ) : null;
      })}
    </div>
  );
}
function Reader({ book: b, back }: { book: Book; back: string }) {
  const [params, update] = useSearchParams();
  const n = Number(params.get("page"));
  const page = Number.isInteger(n) && n >= 1 && n <= b.pages ? n : 1;
  const [zoom, Z] = useState(100),
    [q, Q] = useState(""),
    [open, O] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const active = b.toc.filter((t) => t.page <= page).pop();
  const [failed, F] = useState(0);
  function go(p: number) {
    if (!Number.isInteger(p) || p < 1 || p > b.pages) return;
    const next = new URLSearchParams(params);
    next.set("page", String(p));
    update(next, { replace: true });
    F(0);
    O(false);
    sheet.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    const item = document.querySelector<HTMLElement>(
      '.lib-index [aria-current="page"]',
    );
    if (item && item.parentElement)
      item.parentElement.scrollTop = item.offsetTop - 70;
  }, [page, open]);
  return (
    <div className="lib">
      <div className="lib-head">
        <Link to={back}>
          <ArrowLeft size={17} /> Все книги
        </Link>
        <strong>
          {b.grade} класс · {b.author} · {b.year}
        </strong>
        <button
          className="lib-toggle"
          aria-expanded={open}
          onClick={() => O(!open)}
        >
          <List size={18} /> Содержание
        </button>
      </div>
      <div className="lib-reader">
        <aside className={open ? "expanded" : ""}>
          <h3>Содержание</h3>
          <SearchBox hint="Найти раздел" value={q} set={Q} />
          <small>Приоритет для ЕНТ · оценка ENTcord</small>
          <div className="lib-key">
            {[2, 1, 0].map((i) => (
              <span className={"rank" + i} key={i}>
                {labels[i]}
              </span>
            ))}
          </div>
          <button className="lib-origin" onClick={() => go(b.contents)}>
            Оглавление в книге · с. {b.contents}
          </button>
          <div className="lib-index">
            {b.toc
              .filter((t) => norm(t.title).includes(norm(q)))
              .map((t, i) => (
                <button
                  className={"rank" + t.rank}
                  key={i}
                  title={labels[t.rank]}
                  aria-current={active === t ? "page" : undefined}
                  onClick={() => go(t.page)}
                >
                  <span>{t.title}</span>
                  <b>{t.page}</b>
                </button>
              ))}
            {!b.toc.some((t) => norm(t.title).includes(norm(q))) && (
              <p>Раздел не найден</p>
            )}
          </div>
        </aside>
        <div className="lib-paper">
          <div className="lib-bar">
            <button
              aria-label="Предыдущая страница"
              disabled={page === 1}
              onClick={() => go(page - 1)}
            >
              <ChevronLeft />
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                go(Number(new FormData(e.currentTarget).get("page")));
              }}
            >
              <input
                key={page}
                type="number"
                name="page"
                aria-label="Страница"
                min={1}
                max={b.pages}
                defaultValue={page}
                required
              />{" "}
              / {b.pages}
            </form>
            <button
              aria-label="Следующая страница"
              disabled={page === b.pages}
              onClick={() => go(page + 1)}
            >
              <ChevronRight />
            </button>
            <button
              aria-label="Уменьшить"
              disabled={zoom <= 75}
              onClick={() => Z(zoom - 25)}
            >
              <Minus size={17} />
            </button>
            <button aria-label="Сбросить масштаб" onClick={() => Z(100)}>
              {zoom}%
            </button>
            <button
              aria-label="Увеличить"
              disabled={zoom >= 250}
              onClick={() => Z(zoom + 25)}
            >
              <Plus size={17} />
            </button>
          </div>
          <div ref={sheet} className="lib-sheet">
            {failed === page ? (
              <button onClick={() => F(0)}>Загрузить страницу ещё раз</button>
            ) : (
              <img
                key={page}
                src={base + b.id + "/" + page + "/"}
                style={{ width: zoom + "%" }}
                alt={"Страница " + page}
                onError={() => F(page)}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
