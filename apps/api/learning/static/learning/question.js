// Progressive enhancement: Django JSON fields remain the source for form validation.
document.addEventListener('DOMContentLoaded', () => {
  const field = (key) => document.getElementById('id_' + key)
  const mode = field('kind'),
    options = field('options'),
    pairs = field('pairs'),
    correct = field('correct')
  if (!mode || !options || !pairs || !correct) return
  function read(target) {
    const raw = target.value.trim()
    if (!raw || raw === 'null') return []
    return JSON.parse(raw)
  }
  let values, left, keys
  try {
    values = read(options)
    left = read(pairs)
    keys = read(correct)
  } catch {
    return
  }
  if (
    ![values, left, keys].every(Array.isArray) ||
    !values.every((x) => x && typeof x.id === 'string' && typeof x.text === 'string')
  )
    return
  const el = (tag, text = '', cls = '') => {
    const node = document.createElement(tag)
    node.textContent = text
    node.className = cls
    return node
  }
  const parent = options.closest('.form-row')
  if (!parent) return
  const box = el('div', '', 'orbit-answers')
  const rows = el('div')
  const sides = el('div')
  const add = el('button', '+ Добавить вариант', 'button')
  add.type = 'button'
  box.append(el('h2', 'Варианты и правильный ответ'), rows, add, sides)
  function addOption() {
    const id = Array.from('ABCDEFGHIJKL').find((id) => !values.some((o) => o.id === id))
    if (id) values.push({ id, text: '' })
  }
  if (!values.length) for (let i = 0; i < 4; i++) addOption()
  const match = () => mode.value === 'matching'
  function sync() {
    const filled = values.filter((o) => o.text.trim())
    options.value = JSON.stringify(filled)
    correct.value = JSON.stringify(keys.filter((k) => filled.some((o) => o.id === k)))
    pairs.value = JSON.stringify(match() ? left.slice(0, 2) : [])
  }
  function render() {
    rows.replaceChildren()
    sides.replaceChildren()
    const multiple = mode.value === 'multiple'
    rows.append(
      el(
        'p',
        match()
          ? 'Заполни варианты справа, затем укажи соответствия. Пустые строки пропускаются.'
          : multiple
            ? 'Отметь от одного до трёх правильных ответов. Пустые строки пропускаются.'
            : 'Отметь один правильный ответ. Пустые строки пропускаются.',
      ),
    )
    for (const o of values) {
      const row = el('div', '', 'orbit-option')
      const selector = el('input')
      selector.type = multiple ? 'checkbox' : 'radio'
      selector.name = '_orbit_key'
      selector.checked = keys.includes(o.id)
      selector.setAttribute('aria-label', 'Правильный ответ ' + o.id)
      selector.onchange = () => {
        if (multiple) keys = selector.checked ? [...keys, o.id] : keys.filter((k) => k !== o.id)
        else keys = [o.id]
        sync()
      }
      const input = el('textarea')
      input.rows = 2
      input.value = o.text
      input.placeholder = 'Вариант ' + o.id
      input.setAttribute('aria-label', input.placeholder)
      input.oninput = () => {
        o.text = input.value
        sync()
      }
      const remove = el('button', '×', 'orbit-remove')
      remove.type = 'button'
      remove.disabled = values.length <= 2
      remove.setAttribute('aria-label', 'Удалить вариант ' + o.id)
      remove.onclick = () => {
        values = values.filter((v) => v.id !== o.id)
        keys = match() ? keys.map((k) => (k === o.id ? '' : k)) : keys.filter((k) => k !== o.id)
        render()
      }
      if (!match()) row.append(selector)
      row.append(el('strong', o.id), input, remove)
      rows.append(row)
    }
    if (match()) {
      sides.append(el('h3', 'Левая колонка и соответствия'))
      for (let i = 0; i < 2; i++) {
        const line = el('div', '', 'orbit-option')
        const input = el('textarea')
        input.rows = 2
        input.value = left[i] || ''
        input.placeholder = 'Элемент ' + (i + 1)
        input.setAttribute('aria-label', input.placeholder)
        input.oninput = () => {
          left[i] = input.value
          sync()
        }
        const select = el('select')
        select.setAttribute('aria-label', 'Верная пара ' + (i + 1))
        select.append(new Option('Вариант', ''))
        for (const o of values) select.append(new Option(o.id, o.id))
        select.value = keys[i] || ''
        select.onchange = () => {
          keys[i] = select.value
          sync()
        }
        line.append(input, select)
        sides.append(line)
      }
    }
    add.disabled = values.length >= 12
    sync()
  }
  add.onclick = () => {
    addOption()
    render()
    rows.lastElementChild.querySelector('textarea').focus()
  }
  mode.addEventListener('change', () => {
    keys = []
    render()
  })
  parent.before(box)
  for (const f of [options, pairs, correct]) {
    const original = f.closest('.form-row')
    for (const err of original.querySelectorAll('.errorlist')) box.append(err)
    f.required = false
    original.hidden = true
    original.style.display = 'none'
  }
  render()
})
