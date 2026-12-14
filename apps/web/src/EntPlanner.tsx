import {Forecast} from './Growth'
import { EntCalendar } from "./EntCalendar";
import { useState } from "react";
import {
  LockKeyhole,
  LockKeyholeOpen,
  Check,
  ArrowRight,
  Target,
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
import { appKey, readLocal, targetDays, type Goal } from "./logic";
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
export function Planner({ state, update, toast, refresh }: PageProps) {
  const data = state.user!.planner!;
  const { rows } = data;
  const [draft, set] = useState(() => initial(data, state));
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
  const drift = version !== data.version;
  return (
    <div className="ent-plan">
      <section className="plan-banner">
        <div>
          <label htmlFor="total-goal">Моя цель ЕНТ</label>
          <div>
            <input
              id="total-goal"
              type="number"
              min={lo}
              max={hi}
              value={text}
              onChange={(e) => changeTarget(e.target.value)}
            />{" "}
            / 140
          </div>
          <input
            aria-label="Общий балл"
            type="range"
            min={21}
            max={140}
            value={draft.target}
            onChange={(e) =>
              changeTarget(String(clamp(+e.target.value, lo, hi)))
            }
          />
          <small>
            Доступно от {lo} до {hi} баллов
          </small>
        </div>
        <div>
          <label>
            Дата ЕНТ
            <input
              type="date"
              value={p.date}
              onChange={(e) => set({ ...draft, date: e.target.value })}
            />
          </label>
          <small>
            {p.date
              ? "До экзамена · " + targetDays(p.date) + " дн."
              : "Дату можно указать позже"}
          </small>
        </div>
        <div
          className="plan-ring"
          style={{
            background:
              "conic-gradient(#7653eb " + draft.target / 1.4 + "%,#ffffff70 0)",
          }}
        >
          <b>{Math.round(draft.target / 1.4)}%</b>
        </div>
      </section>
      <EntCalendar />
      <Forecast data={data}/>
      {!valid && (
        <div className="notice error" role="alert">
          Выбери целое число от {lo} до {hi} или сними фиксацию. Ниже сохранено
          распределение на {draft.target} баллов.
        </div>
      )}
      <div className="plan-layout">
        <section className="panel inset">
          <div className="section-head">
            <h2>Баллы по предметам</h2>
            <b>{sum(draft.scores)} / 140</b>
          </div>
          <p className="subtle">
            Закрепи балл замком. Остаток распределится между свободными
            предметами.
          </p>
          {rows.map((r, i) => {
            const locked = draft.locked[i],
              cur = current[i],
              n = draft.scores[i];
            const low = Math.max(r.min, draft.target - hi + r.max),
              high = Math.min(r.max, draft.target - lo + r.min);
            return (
              <div key={r.code} className="plan-row">
                <SubjectIcon code={r.code} />
                <div>
                  <strong>{r.title}</strong>
                  <small>
                    Мин. {r.min} ·{" "}
                    {cur === null
                      ? "Нет результата"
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
        <aside className="plan-side">
          <section className="panel inset">
            <h2>{personal ? "Твой план" : "Варианты цели"}</h2>
            <p className="subtle">
              {personal
                ? "По введённым и доступным результатам · " +
                  present +
                  " из 140. " +
                  (draft.target > present
                    ? "Нужно ещё " + (draft.target - present) + " баллов."
                    : "Цель набрана.")
                : "Сравни варианты или введи результаты пяти предметов для рекомендации."}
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
                  {o.scores.every((v, k) => draft.scores[k] === v) && (
                    <Check size={16} />
                  )}
                </strong>
                <span>
                  {o.scores.map((x, i) => (
                    <b key={i} title={rows[i].title}>
                      {x}
                    </b>
                  ))}
                </span>
                {personal && j === 0 && (
                  <small>Рекомендуем по твоим баллам</small>
                )}
              </button>
            ))}
            <small>
              Порядок баллов совпадает со списком предметов.
              {options.length === 1
                ? " При этих ограничениях варианты совпадают."
                : ""}
            </small>
          </section>
          <section className="panel inset">
            <h2>Мои результаты</h2>
            <p className="subtle">
              Укажи баллы последнего пробника. Они не меняют статистику.
            </p>
            {rows.map((r, i) => (
              <label className="plan-baseline" key={r.code}>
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
            <details>
              <summary>Как считаем рекомендацию</summary>
              <p>
                Предлагаем распределение с меньшими изменениями от текущих
                баллов. Учитываем запас до максимума. Для автоматических оценок
                учитываем также разброс и динамику. Замки остаются в силе.
              </p>
              <p>
                После 3 независимых полных пробников по предмету за 90 дней
                используем среднее последних 5. Введённый балл заменяет среднее.
                При автоматических оценках по всем предметам показываем сумму
                минимумов и максимумов. Это ориентир, без гарантии результата.
              </p>
            </details>
          </section>
        </aside>
      </div>
      <div className="panel plan-save">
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
          {busy ? "Сохранение…" : dirty ? "Сохранить план" : "План сохранён"}
        </button>
      </div>
    </div>
  );
}
