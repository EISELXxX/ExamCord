import { appKey } from './logic'
import { maxScore } from './api'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { blank, scopedState, type Track } from './api'
import { Catalog, Exam, Home, TrackPending } from './Pages'

const noop = () => {}
it('keeps the primary pair but uses the founder selection across screens', () => {
  const user = {
    id: 7,
    name: 'Test',
    email: '',
    beta: true,
    staff: false,
    track: 'infomat' as const,
    course: { subject: 'biology', expiresAt: null },
    founderSubjects: [
      { code: 'biology', title: 'Биология' },
      { code: 'law', title: 'Основы права' },
    ],
  }
  const state = scopedState({ ...blank, user })
  expect(state.user?.course?.subject).toBe('biology')
  expect(scopedState({ ...blank, user: { ...user, founderSubjects: [] } }).user?.course).toBeNull()
  const props = {
    state,
    login: noop,
    update: noop,
    toast: noop,
    refresh: async () => {},
    editGoal: noop,
    goal: null,
    directions: noop,
  }
  for (const page of [<Home {...props} />, <Catalog {...props} />, <Exam {...props} />]) {
    const html = renderToStaticMarkup(<MemoryRouter>{page}</MemoryRouter>)
    expect(html).toContain('Биология')
    expect(html).not.toMatch(/информатик|Инфомат|40 заданий/i)
  }
})
const screens = (track: Track | null, open = false) => {
  const user = {
    id: 1,
    name: 'Student',
    email: '',
    beta: true,
    staff: false,
    track,
    course: open ? { subject: 'informatics', expiresAt: null } : null,
  }
  return renderToStaticMarkup(
    <MemoryRouter>
      <Home
        state={{ ...blank, user }}
        update={noop}
        refresh={async () => {}}
        login={noop}
        toast={noop}
        goal={null}
        editGoal={noop}
        directions={noop}
      />
      {!open && <TrackPending track={track} path="/exam" login={noop} />}
    </MemoryRouter>,
  )
}

describe('subject visibility on the home and exam screens', () => {
  it.each([
    ['geo_bio', 'География', 'Биология'],
    ['chem_bio', 'Химия', 'Биология'],
    ['law_history', 'Основы права', 'Всемирная история'],
  ] as const)('shows the assigned pair for %s', (track, first, second) => {
    const html = screens(track)
    expect(html).toContain(first)
    expect(html).toContain(second)
    expect(html).not.toMatch(/Информатик|Математик|Инфомат/i)
  })
  it('does not prompt a signed-in newcomer to log in again or suggest any subject', () => {
    const html = screens(null)
    expect(html).toContain('Кабинет создан')
    expect(html).not.toMatch(/Информатик|Математик|Хими[яи]|Биологи|Войти/i)
  })
  it('keeps the assigned pair visible but locks a closed course', () => {
    expect(screens('infomat')).toContain('Доступ закрыт')
    expect(screens('infomat', true)).toContain('Информатика')
    expect(screens('infomat', true)).not.toContain('Доступ закрыт')
  })
})

it('isolates the selected subject and its local target from the other courses', () => {
  const user = {
    id: 18,
    name: 'Test',
    email: '',
    beta: true,
    staff: false,
    track: 'chem_bio' as const,
    subjects: [
      { code: 'biology', title: 'Биология', group: 'profile' as const, status: 'open' as const },
      {
        code: 'reading-literacy',
        title: 'Грамотность чтения',
        group: 'common' as const,
        status: 'soon' as const,
      },
    ],
    course: { subject: 'biology', expiresAt: null },
    selectedSubject: 'biology',
  }
  const state = scopedState({ ...blank, user })
  expect(state.user?.course?.subject).toBe('biology')
  const pending = scopedState({ ...state, user: { ...user, selectedSubject: 'reading-literacy' } })
  expect(pending.user?.course).toBeNull()
  expect(appKey(state)).not.toBe(appKey(pending))
  expect(maxScore(pending)).toBe(10)
  expect(maxScore(state)).toBe(50)
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <Home
        state={pending}
        login={noop}
        update={noop}
        toast={noop}
        refresh={async () => {}}
        editGoal={noop}
        goal={null}
        directions={noop}
      />
    </MemoryRouter>,
  )
  expect(html).toContain('Грамотность чтения')
  expect(html).not.toMatch(/Информатика|Инфомат|40 заданий|Биология/)
})
