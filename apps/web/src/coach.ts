import {nextForm,practiceUrl} from './variants'
import type { State } from './api'
import type { Row } from './planner'

export function forecast(row: Row) {
  const scores = row.samples.slice(0, 5)
  if (scores.length < 3) return null
  const weights = scores.map((_, i) => scores.length - i)
  const center = Math.round(
    scores.reduce((n, x, i) => n + x * weights[i], 0) / weights.reduce((a, b) => a + b),
  )
  return { center, low: Math.min(...scores), high: Math.max(...scores), count: scores.length }
}

export function steps(s: State) {
  const out: { title: string; why: string; to: string; action: string; review?: number }[] = []
  if (s.active)
    return [
      {
        title: s.active.title,
        why: 'Заверши начатую попытку, чтобы учесть ответы.',
        to:
          '/play/' +
          s.active.mode +
          (s.active.topicId ? '/' + s.active.topicId : '') +
          ((s.active.form ?? 1) > 1 ? '?form=' + s.active.form : ''),
        action: 'Продолжить',
      },
    ]
  const used = new Set<number>()
  const gap = s.user?.placement?.result?.rows.find(r=>r.correct<r.total && !s.read.includes(r.topic))
  const first = gap && s.topics.find(t=>t.id===gap.topic)
  if(first && gap){
    used.add(first.id)
    out.push({title:first.title,why:'Диагностика · '+gap.correct+' из '+gap.total+' верно',to:'/lesson/'+first.id,action:'Изучить'})
  }
  if (s.repeatCount)
    out.push({
      title: 'Повторение карточек',
      why: 'Уже пора повторить · ' + s.repeatCount,
      to: '/cards',
      action: 'Повторить',
    })
  for (const e of s.evidence ?? []) {
    const topic = s.topics.find((t) => t.id === e.topic)
    if (!topic || used.has(topic.id) || e.percent >= 80 || e.n < 5) continue
    const skill = s.skills?.find((v) => v.topicId === e.topic && v.percent !== null && v.percent < 80)
    out.push({
      title: topic.title,
      why:
        e.percent +
        '% баллов · разных заданий ' +
        e.n +
        (skill ? ' · Повтори навык «' + skill.title + '»' : ''),
      to: '/lesson/' + topic.id,
      action: 'Разобрать тему',
      review: e.error ?? undefined,
    })
    used.add(topic.id)
  }
  for (const t of s.topics) {
    if (used.has(t.id) || !s.read.includes(t.id)) continue
    const quiz=nextForm(t,'quiz',s.history),test=nextForm(t,'test',s.history)
    if (quiz===1 || (quiz && !test))
      out.push({
        title: t.title,
        why: 'Конспект прочитан. Проверь себя с подсказками.',
        to: practiceUrl(t.id,'quiz',quiz),
        action: 'Квиз',
      })
    else if (test && !s.evidence?.some((e) => e.topic === t.id && e.n >= 5))
      out.push({
        title: t.title,
        why: 'Пока мало самостоятельных ответов.',
        to: practiceUrl(t.id,'test',test),
        action: 'Пройти тест',
      })
  }
  const next = s.topics.find((t) => !used.has(t.id) && !s.read.includes(t.id))
  if (next)
    out.push({
      title: next.title,
      why: 'Следующая непрочитанная тема по программе.',
      to: '/lesson/' + next.id,
      action: 'Читать',
    })
  if (s.examReady)
    out.push({
      title: 'Пробный экзамен',
      why: 'Проверь результат в условиях экзамена.',
      to: '/exam',
      action: 'К пробнику',
    })
  if(!out.length){
    for(const topic of s.topics){
      for(const mode of ['quiz','test'] as const){
        const i=nextForm(topic,mode,s.history)
        if(i)out.push({title:topic.title,why:'Ещё не пройдено',to:practiceUrl(topic.id,mode,i),action:(mode==='quiz'?'Квиз ':'Тест ')+i})
      }
    }
  }
  if (!out.length && s.due.length)
    out.push({ title: 'Новые карточки', why: 'Закрепи материал занятия.', to: '/cards', action: 'Карточки' })
  return out.slice(0, 3)
}
