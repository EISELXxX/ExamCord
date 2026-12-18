import { Forecast } from "./Growth";
import { EntCalendar } from "./EntCalendar";
import { useRef, useState, type CSSProperties } from "react";
import {
  LockKeyhole,
  LockKeyholeOpen,
  Check,
  ArrowRight,
  Target,
  Minus,
  Plus,
  CalendarDays,
  CheckCircle2,
  SlidersHorizontal,
  ChartColumn,
  Save,
  ChevronDown,
  NotebookPen,
} from "lucide-react";
import { Link } from "react-router-dom";
import { post, stale, type PageProps, type State } from "./api";
import { SubjectIcon } from "./Subjects";
import {
  allocate,
  changeScore,
  clamp,
  limits,
  sum,
  variants,
  type Plan,
  type PlannerData,
} from "./planner";
import { appKey, dateKey, readLocal, targetDays, type Goal } from "./logic";
import "./planner.css";

export function PlanLink({ state }: { state: State }) {
  const data = state.user?.planner;
  if (!data) return null;
  return (
    <Link to="/plan" className="panel plan-link">
      <Target />
      <strong>Моя цель ЕНТ</strong>
      <span>
        {data.plan ? data.plan.target + " / 140" : "Рассчитать баллы"}
      </span>
      <ArrowRight size={17} />
    </Link>
  );
}

function initial(data: PlannerData, state: State) {
  if (data.plan) return data.plan;
  const { rows } = data;
  const p: Plan = {
    target: 125,
    locked: rows.map(() => false),
    scores: [],
    manual: rows.map(() => null),
    date: "",
  };
  const local = rows.map((r) =>
    readLocal<Goal | null>(
      appKey({ ...state, user: { ...state.user!, selectedSubject: r.code } }) +
        "goal",
      null,
    ),
  );
  p.scores = rows.map((r, i) =>
    clamp(local[i]?.score ?? Math.round((r.max * 125) / 140), r.min, r.max),
  );
  if (local.some(Boolean)) p.target = sum(p.scores);
  else
    p.scores = allocate(
      rows,
      p,
      rows.map((r) => (r.max * p.target) / 140),
    )!;
  p.date = local.find((g) => g?.date)?.date ?? "";
  return p;
}
const shortNames: Record<string, string> = {
  informatics: "Инф.",
  mathematics: "Мат.",
  chemistry: "Хим.",
  biology: "Био.",
  geography: "Гео.",
  law: "Право",
  "world-history": "ВИ",
  "kazakhstan-history": "Ист. КЗ",
  "reading-literacy": "Чтение",
  "math-literacy": "Мат. гр.",
};

function fill(value: number, min: number, max: number) {
  return {
    "--fill": (max === min ? 100 : (100 * (value - min)) / (max - min)) + "%",
  } as CSSProperties;
}

function examTime(date: string) {
  if (!date) return "Можно указать позже";
  if (date < dateKey(new Date())) return "Экзамен уже прошёл";
  const days = targetDays(date);
  if (!days) return "Экзамен сегодня";
  if (days === 1) return "Экзамен завтра";
  const form = new Intl.PluralRules("ru").select(days);
  return (
    "До экзамена " +
    days +
    (form === "one" ? " день" : form === "few" ? " дня" : " дней")
  );
}

export function Planner({ state, update, toast, refresh }: PageProps) {
  const data = state.user!.planner!;
  const { rows } = data;
  const firstMissing = useRef<HTMLInputElement>(null);
  const [startingPlan, setStartingPlan] = useState(() => initial(data, state));
  const [draft, set] = useState(startingPlan);
  const [version, stamp] = useState(data.version);
  const [text, T] = useState(String(draft.target));
  const [busy, B] = useState(false);
  const [error, E] = useState("");
  const [lo, hi] = limits(rows, draft);
  const goal = Number(text);
  const valid = Number.isInteger(goal) && goal >= lo && goal <= hi;
  const p = { ...draft, target: goal };
  const {
    current,
    personal,
    variants: options,
    estimates,
  } = variants(rows, valid ? p : draft);
  const auto = estimates.every(Boolean) && p.manual.every((v) => v === null);
  const present = sum(current.map((v) => v ?? 0));
  const dirty =
    !valid ||
    !data.plan ||
    JSON.stringify([draft.scores, draft.manual, draft.locked, draft.date]) !==
      JSON.stringify([
        data.plan.scores,
        data.plan.manual,
        data.plan.locked,
        data.plan.date,
      ]);
  function changeTarget(value: string) {
    T(value);
    const target = Number(value);
    if (!Number.isInteger(target) || target < lo || target > hi) return;
    set({
      ...draft,
      target,
      scores: allocate(rows, { ...draft, target }, draft.scores)!,
    });
  }
  async function save(reset = false) {
    if (busy) return;
    B(true);
    E("");
    try {
      const next = await post<State>("plan/", {
        ...draft,
        version,
        track: state.user!.track,
        ownerId: state.user!.id,
        reset,
      });
      const fresh = next.user!.planner!;
      const value = initial(fresh, next);
      stamp(fresh.version);
      setStartingPlan(value);
      set(value);
      T(String(value.target));
      update(next);
      toast(reset ? "Общий план удалён" : "План сохранён в кабинете");
    } catch (e) {
      if (!stale(e))
        E(
          e instanceof Error && e.message === "conflict"
            ? "План изменён в другой вкладке. Обнови данные."
            : "Не удалось сохранить план. Проверь подключение.",
        );
    } finally {
      B(false);
    }
  }
  const editing = dirty && (data.plan !== null || draft !== startingPlan);
  const drift = version !== data.version;
  return (
    <div className="ent-plan">
      <section className="plan-banner">
        <div className="plan-target">
          <label htmlFor="total-goal">
            <Target size={18} />
            Целевой балл
          </label>
          <div className="plan-number">
            <input
              id="total-goal"
              type="number"
              min={lo}
              max={hi}
              inputMode="numeric"
              value={text}
              aria-invalid={!valid}
              onChange={(e) => changeTarget(e.target.value)}
            />
            <span>/ 140</span>
            <button
              type="button"
              aria-label="Уменьшить цель"
              disabled={draft.target <= lo}
              onClick={() => changeTarget(String(draft.target - 1))}
            >
              <Minus size={17} />
            </button>
            <button
              type="button"
              aria-label="Увеличить цель"
              disabled={draft.target >= hi}
              onClick={() => changeTarget(String(draft.target + 1))}
            >
              <Plus size={17} />
            </button>
          </div>
          <input
            aria-label="Общий балл"
            type="range"
            min={lo}
            max={hi}
            style={fill(draft.target, lo, hi)}
            disabled={lo === hi}
            value={draft.target}
            onChange={(e) => changeTarget(e.target.value)}
          />
          <div className="plan-scale">
            <small>
              {lo === hi ? "Все баллы закреплены" : "От " + lo + " до " + hi}
            </small>
            <small>{Math.round(draft.target / 1.4)}% от максимума</small>
          </div>
        </div>
        <div className="plan-date">
          <label htmlFor="exam-day">
            <CalendarDays size={18} />
            Дата ЕНТ
          </label>
          <input
            id="exam-day"
            type="date"
            value={draft.date}
            onChange={(e) => set({ ...draft, date: e.target.value })}
          />
          <small>{examTime(draft.date)}</small>
        </div>
      </section>
      <div className="plan-tools">
        <EntCalendar />
        <Forecast data={data} />
      </div>
      {!valid && (
        <div className="notice error" role="alert">
          Выбери целое число от {lo} до {hi} или сними фиксацию. Ниже показано
          распределение на {draft.target} баллов.
        </div>
      )}
      <div className="plan-layout">
        <section className="panel inset plan-scores">
          <div className="section-head">
            <h2>
              <SlidersHorizontal />
              Баллы по предметам
            </h2>
            <b>{sum(draft.scores)} / 140</b>
          </div>
          <p className="subtle">
            Закрепи балл замком. Остальные баллы распределятся автоматически.
          </p>
          {rows.map((r, i) => {
            const locked = draft.locked[i],
              cur = current[i],
              n = draft.scores[i];
            const low = Math.max(r.min, draft.target - hi + r.max),
              high = Math.min(r.max, draft.target - lo + r.min);
            return (
              <div key={r.code} className="plan-row" data-index={i}>
                <SubjectIcon code={r.code} />
                <div>
                  <strong>{r.title}</strong>
                  <small>
                    Минимум {r.min} ·{" "}
                    {cur === null
                      ? "Нет данных"
                      : cur +
                        " сейчас · " +
                        (n > cur
                          ? "+" + (n - cur) + " до цели"
                          : "цель достигнута")}
                  </small>
                </div>
                <b>
                  {n} <small>/ {r.max}</small>
                </b>
                <button
                  type="button"
                  className="icon-btn"
                  title={locked ? "Открепить балл" : "Закрепить балл"}
                  aria-label={"Закрепить · " + r.title}
                  aria-pressed={locked}
                  onClick={() => {
                    T(String(draft.target));
                    set({
                      ...draft,
                      locked: p.locked.map((x, j) => (i === j ? !x : x)),
                    });
                  }}
                >
                  {locked ? (
                    <LockKeyhole size={17} />
                  ) : (
                    <LockKeyholeOpen size={17} />
                  )}
                </button>
                <input
                  type="range"
                  aria-label={r.title}
                  min={r.min}
                  max={r.max}
                  value={n}
                  style={fill(n, r.min, r.max)}
                  disabled={!valid || locked || low >= high}
                  onChange={(e) =>
                    set(changeScore(rows, draft, i, +e.target.value))
                  }
                />
              </div>
            );
          })}
          <small>
            Учтены предметные минимумы ЕНТ. У вузов и направлений есть
            дополнительные требования.
          </small>
        </section>
        <aside className="panel inset plan-side">
          <h2>
            <ChartColumn />
            {personal ? "Твой план" : "Варианты цели"}
          </h2>
          <p className="subtle">
            {personal
              ? "По твоим результатам — " +
                present +
                " из 140. " +
                (draft.target > present
                  ? "Нужно ещё " + (draft.target - present) + " баллов."
                  : "Цель набрана.")
              : "Выбери вариант или настрой баллы самостоятельно."}
          </p>
          {auto && (
            <p>
              Диапазон по пробникам · {sum(estimates.map((e) => e!.low))}–
              {sum(estimates.map((e) => e!.high))}
            </p>
          )}
          {options.map((o, j) => (
            <button
              type="button"
              className="plan-option"
              disabled={!valid}
              aria-pressed={o.scores.every((v, k) => draft.scores[k] === v)}
              key={o.label}
              onClick={() => set({ ...draft, scores: o.scores })}
            >
              <strong>
                {o.label}
                <span className="plan-radio">
                  <Check size={13} />
                </span>
              </strong>
              <span className="plan-breakdown">
                {o.scores.map((x, i) => (
                  <span key={rows[i].code} title={rows[i].title}>
                    <small>{shortNames[rows[i].code] ?? rows[i].title}</small>
                    <b>{x}</b>
                  </span>
                ))}
              </span>
              {personal && j === 0 && (
                <small>Рекомендуем по твоим баллам</small>
              )}
            </button>
          ))}
          {!personal && (
            <button
              className="plan-suggestion"
              type="button"
              onClick={() => {
                firstMissing.current?.focus({ preventScroll: true });
                firstMissing.current?.scrollIntoView({ block: "center" });
              }}
            >
              <NotebookPen size={20} />
              <span>
                Подобрать по моим баллам
                <small>Добавь результаты пробника</small>
              </span>
              <ArrowRight size={17} />
            </button>
          )}
          {options.length === 1 && (
            <small>При этих ограничениях варианты совпадают.</small>
          )}
        </aside>
      </div>
      <section className="panel inset plan-results">
        <h2>
          <NotebookPen />
          Мои результаты
        </h2>
        <p className="subtle">
          Введи баллы последнего пробника по пяти предметам, чтобы получить
          рекомендацию. Статистика не изменится.
        </p>
        <div className="plan-fields">
          {rows.map((r, i) => (
            <label className="plan-baseline" key={r.code}>
              <SubjectIcon code={r.code} />
              <span>
                {r.title}
                <small>
                  {p.manual[i] !== null
                    ? "Вручную"
                    : estimates[i]
                      ? "Среднее за " + r.samples.length + " пробн."
                      : "До " + r.max + " баллов"}
                </small>
              </span>
              <input
                type="number"
                min={0}
                max={r.max}
                ref={i === current.indexOf(null) ? firstMissing : undefined}
                aria-label={"Результат · " + r.title}
                placeholder={String(estimates[i]?.avg ?? "—")}
                value={p.manual[i] ?? ""}
                onChange={(e) => {
                  const value = e.target.value;
                  set({
                    ...draft,
                    manual: p.manual.map((v, k) =>
                      k !== i
                        ? v
                        : value === ""
                          ? null
                          : clamp(Math.round(+value), 0, r.max),
                    ),
                  });
                }}
              />
            </label>
          ))}
        </div>
        <details>
          <summary>
            Как считаем рекомендацию <ChevronDown size={16} />
          </summary>
          <p>
            Предлагаем распределение с меньшими изменениями от текущих баллов.
            Учитываем запас до максимума. Для автоматических оценок учитываем
            также разброс и динамику. Замки остаются в силе.
          </p>
          <p>
            После 3 независимых полных пробников по предмету за 90 дней
            используем среднее последних 5. Введённый балл заменяет среднее. При
            автоматических оценках по всем предметам показываем сумму минимумов
            и максимумов. Это ориентир, без гарантии результата.
          </p>
        </details>
      </section>
      <div
        className={editing ? "panel plan-save is-editing" : "panel plan-save"}
      >
        <div className="plan-status">
          {dirty ? <Target size={20} /> : <CheckCircle2 size={20} />}
          <strong>Цель · {draft.target} / 140</strong>
          {editing && valid && <small>Есть несохранённые изменения</small>}
        </div>
        {error && <span role="alert">{error}</span>}
        {drift ? (
          <button
            className="btn"
            onClick={() => {
              const v = initial(data, state);
              set(v);
              T(String(v.target));
              stamp(data.version);
              E("");
            }}
          >
            Загрузить изменённый план
          </button>
        ) : (
          error && (
            <button className="btn" onClick={refresh}>
              Обновить
            </button>
          )
        )}
        {data.plan && (
          <button
            className="text-link"
            disabled={busy || drift}
            onClick={() => {
              if (window.confirm("Удалить общий план и введённые результаты?"))
                void save(true);
            }}
          >
            Удалить план
          </button>
        )}
        <button
          className="btn primary"
          disabled={busy || !valid || !dirty || drift}
          onClick={() => void save()}
        >
          {dirty ? <Save size={17} /> : <Check size={17} />}
          {busy ? "Сохранение…" : dirty ? "Сохранить план" : "План сохранён"}
        </button>
      </div>
    </div>
  );
}
