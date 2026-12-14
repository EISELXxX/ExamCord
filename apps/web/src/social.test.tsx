import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { activityFor, FriendsButton, SocialShell } from './Social'

it('shares only the type of activity, without subject, lesson or result', () => {
  expect(activityFor('/play/exam')).toBe('exam')
  expect(activityFor('/play/test/19')).toBe('test')
  expect(activityFor('/play/quiz/1')).toBe('test')
  expect(activityFor('/books/73')).toBe('books')
  expect(activityFor('/lesson/5')).toBe('lesson')
  expect(activityFor('/cards/5')).toBe('cards')
  expect(activityFor('/results/23')).toBe('')
  expect(activityFor('/profile')).toBe('')
})

it('hides social controls during an exam and outside a session', () => {
  function header(path: string, exam: boolean, id?: number) {
    return renderToStaticMarkup(
      <SocialShell path={path} connected exam={exam} id={id}>
        <FriendsButton />
      </SocialShell>,
    )
  }
  expect(header('/', false, 1)).toContain('Друзья')
  expect(header('/play/exam', false, 1)).toBe('')
  expect(header('/', true, 1)).toBe('')
  expect(header('/', false)).toBe('')
})
