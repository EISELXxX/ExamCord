import type { Topic, Result } from './api'

export type PracticeMode = 'quiz' | 'test'
export function formSizes(topic: Topic, mode: PracticeMode): number[] {
  return (
    topic.forms?.[mode] ??
    (mode === 'quiz'
      ? Array(Math.floor((topic.quizCount ?? 0) / 5)).fill(5)
      : topic.testCount
        ? [Math.min(topic.testCount, 10)]
        : [])
  )
}
export function practiceUrl(id: number, mode: PracticeMode, form = 1) {
  return '/play/' + mode + '/' + id + (form > 1 ? '?form=' + form : '')
}
export function lastResult(history: Result[], id: number, mode: PracticeMode, form: number) {
  return history.find(
    (r) =>
      r.topicId === id &&
      r.mode === mode &&
      r.purpose === 'practice' &&
      r.sameForm !== false &&
      (r.form ?? 1) === form,
  )
}
export function nextForm(topic: Topic, mode: PracticeMode, history: Result[]) {
  return formSizes(topic, mode).findIndex((_, i) => !lastResult(history, topic.id, mode, i + 1)) + 1
}
