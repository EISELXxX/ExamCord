import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { blank, type Track } from './api'
import { Home, TrackPending } from './Pages'

const noop = () => {}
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
