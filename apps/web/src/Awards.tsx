import {
  Crown,
  Flame,
  Feather,
  Layers,
  Orbit,
  Medal,
  Brain,
  Star,
  Gem,
  Rocket,
  Sparkles,
  Trophy,
} from 'lucide-react'

export type Growth = {
  xp: number
  streak: number
  tried: number
  solved: number
  cards: number
  badges: Record<string, [number, number]>
}
export const rarities = ['Обычная', 'Необычная', 'Редкая', 'Эпическая', 'Легендарная', 'Особая']
export const collections = ['Старт', 'Практика', 'Память', 'Ритм']
export const awards: Record<string, [string, string, number, number, typeof Crown]> = {
  beta: ['Первый состав', 'Участвовать в закрытой бете', 5, 0, Crown],
  start: ['Первый шаг', 'Дать первый ответ в завершённом занятии', 0, 0, Feather],
  quiz: ['Разминка', 'Ответить на все вопросы в трёх разных квизах', 1, 1, Rocket],
  test: ['На орбите', 'Пройти пять разных тестов без пропусков', 2, 1, Orbit],
  perfect: ['Безупречно', 'Набрать максимум в тесте из 10 и более заданий', 3, 1, Sparkles],
  solver: ['Пятьдесят решений', 'Верно решить 50 разных заданий', 2, 1, Star],
  expert: ['Знаток', 'Верно решить 250 разных заданий', 3, 1, Medal],
  ace: ['Чистые 50', 'Получить 50 из 50 на пробнике из новых заданий', 4, 1, Trophy],
  cards: ['В колоде', 'Накопить 25 повторений карточек', 1, 2, Layers],
  memory: ['Феноменальная память', 'Накопить 500 повторений карточек', 4, 2, Brain],
  week: ['В ударе', 'Заниматься 7 дней подряд', 2, 3, Flame],
  month: ['Дисциплина', 'Заниматься 30 дней подряд', 4, 3, Gem],
}
export function Emblem({ code }: { code: string }) {
  const [name, , tier, , Icon] = awards[code]
  return (
    <span className={'emblem tier-' + tier} title={name} aria-label={name} role="img">
      <Icon />
    </span>
  )
}
export function Shelf({ pins }: { pins?: string[] }) {
  return pins?.length ? (
    <div className="award-shelf">
      {pins.map(
        (k) =>
          awards[k] && (
            <span key={k}>
              <Emblem code={k} />
              {awards[k][0]}
            </span>
          ),
      )}
    </div>
  ) : null
}
export function unlocked(g?: Growth) {
  return Object.keys(awards).filter((k) => g?.badges[k] && g.badges[k][0] >= g.badges[k][1])
}
