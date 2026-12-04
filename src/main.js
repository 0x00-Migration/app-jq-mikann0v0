import { actions } from 'acde:actions'

/// <reference types="@acde/api/app" />

const $ = (id) => document.getElementById(id)

const examples = {
  people: {
    input: JSON.stringify(
      {
        people: [
          { name: 'Ada', age: 36, city: 'London' },
          { name: 'Linus', age: 55, city: 'Portland' },
          { name: 'Grace', age: 45, city: 'New York' },
        ],
      },
      null,
      2,
    ),
    filter: '.people[] | select(.age > 40) | .name',
  },
  repo: {
    input: JSON.stringify(
      {
        name: 'jq',
        stars: 36508,
        license: 'MIT',
        topics: ['json', 'cli', 'query'],
      },
      null,
      2,
    ),
    filter: '{name, stars, first_topic: .topics[0]}',
  },
  broken: { input: '{ "x": 1, }', filter: '.' },
}

let runTimer = null
let running = false
let pendingRun = false

function setStatus(message) {
  $('status').textContent = message || ''
}

function setError(message) {
  $('error').textContent = message || ''
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `请求失败：${response.status}`)
  }
  return data
}

async function run() {
  if (running) {
    pendingRun = true
    return
  }
  running = true
  setStatus('正在运行…')
  setError('')
  const input = $('json-input').value
  const filter = $('filter').value
  try {
    const data = await api('/api/run', {
      method: 'POST',
      body: JSON.stringify({ input, filter }),
    })
    $('result').textContent = data.output || ''
    if (data.ok) {
      setStatus(`执行成功（退出码 ${data.code}）`)
    } else {
      setError(data.error || '表达式执行失败')
      setStatus('执行失败')
    }
  } catch (error) {
    $('result').textContent = ''
    setError(error.message)
    setStatus('执行失败')
  } finally {
    running = false
    if (pendingRun) {
      pendingRun = false
      runTimer = setTimeout(run, 0)
    }
  }
}

function scheduleRun() {
  clearTimeout(runTimer)
  runTimer = setTimeout(run, 300)
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
}

async function loadFavorites() {
  try {
    const data = await api('/api/favorites')
    const list = $('fav-list')
    list.replaceChildren()
    if (!data.favorites.length) {
      const li = document.createElement('li')
      li.textContent = '还没有保存的表达式。'
      list.appendChild(li)
      return
    }
    for (const fav of data.favorites) {
      const li = document.createElement('li')
      const info = document.createElement('div')
      const code = document.createElement('code')
      code.textContent = fav.filter
      const small = document.createElement('small')
      small.textContent = fav.name
      info.append(code, small)
      const actions = document.createElement('div')
      actions.className = 'row'
      const apply = document.createElement('button')
      apply.type = 'button'
      apply.textContent = '应用'
      apply.setAttribute('aria-label', `应用表达式 ${fav.name}`)
      apply.onclick = () => {
        $('filter').value = fav.filter
        setStatus(`已应用：${fav.name}`)
        scheduleRun()
      }
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.textContent = '删除'
      remove.setAttribute('aria-label', `删除表达式 ${fav.name}`)
      let armed = false
      remove.onclick = async () => {
        // confirm() is always false in the Dopame runtime: use a two-step button.
        if (!armed) {
          armed = true
          remove.textContent = '再点一次确认'
          return
        }
        await api('/api/favorites?name=' + encodeURIComponent(fav.name), { method: 'DELETE' })
        setStatus(`已删除：${fav.name}`)
        await loadFavorites()
      }
      actions.append(apply, remove)
      li.append(info, actions)
      list.appendChild(li)
    }
  } catch (error) {
    setError(error.message)
  }
}

async function saveFavorite() {
  const name = $('fav-name').value.trim()
  const filter = $('filter').value
  if (!name) {
    setError('请先填写表达式名称')
    return
  }
  try {
    await api('/api/favorites', {
      method: 'POST',
      body: JSON.stringify({ name, filter }),
    })
    $('fav-name').value = ''
    setStatus(`已保存表达式：${name}`)
    setError('')
    await loadFavorites()
  } catch (error) {
    setError(error.message)
  }
}

async function compare() {
  const filters = $('compare-filters').value.split('\n').map((s) => s.trim()).filter(Boolean)
  const target = $('compare-result')
  target.textContent = '正在比较…'
  try {
    const data = await api('/api/compare', {
      method: 'POST',
      body: JSON.stringify({ input: $('json-input').value, filters }),
    })
    target.replaceChildren()
    const table = document.createElement('table')
    const head = document.createElement('tr')
    for (const title of ['表达式', '结果']) {
      const th = document.createElement('th')
      th.textContent = title
      head.appendChild(th)
    }
    table.appendChild(head)
    for (const item of data.results) {
      const tr = document.createElement('tr')
      const th = document.createElement('th')
      th.textContent = item.filter
      const td = document.createElement('td')
      const pre = document.createElement('pre')
      pre.textContent = item.ok ? item.output : item.error
      td.appendChild(pre)
      tr.append(th, td)
      table.appendChild(tr)
    }
    target.appendChild(table)
    setStatus(`已比较 ${data.results.length} 条表达式`)
  } catch (error) {
    target.textContent = error.message
    setError(error.message)
  }
}

async function loadHistory() {
  const target = $('history-result')
  try {
    const data = await api('/api/history')
    target.replaceChildren()
    if (!data.history.length) {
      target.textContent = '还没有运行记录。'
      return
    }
    const table = document.createElement('table')
    const head = document.createElement('tr')
    for (const title of ['时间', '表达式', '输入 / 输出预览', '操作']) {
      const th = document.createElement('th')
      th.textContent = title
      head.appendChild(th)
    }
    table.appendChild(head)
    for (const item of data.history) {
      const tr = document.createElement('tr')
      for (const value of [
        new Date(item.ts).toLocaleString(),
        item.filter,
        `${item.inputPreview} → ${item.outputPreview}`,
      ]) {
        const td = document.createElement('td')
        td.textContent = value
        tr.appendChild(td)
      }
      const actionCell = document.createElement('td')
      const apply = document.createElement('button')
      apply.type = 'button'
      apply.textContent = '回填表达式'
      apply.setAttribute('aria-label', `回填历史表达式 ${item.filter}`)
      apply.onclick = () => {
        $('filter').value = item.filter
        setStatus('已回填历史表达式')
        scheduleRun()
      }
      actionCell.appendChild(apply)
      tr.appendChild(actionCell)
      table.appendChild(tr)
    }
    target.appendChild(table)
  } catch (error) {
    target.textContent = error.message
  }
}

function installFileHandlers() {
  const fileInput = $('json-file')
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0]
    if (!file) return
    $('json-input').value = await file.text()
    setStatus(`已打开：${file.name}`)
    scheduleRun()
  })
  addEventListener('dragover', (event) => event.preventDefault())
  addEventListener('drop', async (event) => {
    event.preventDefault()
    const file = event.dataTransfer?.files?.[0]
    if (!file) return
    $('json-input').value = await file.text()
    setStatus(`已拖入：${file.name}`)
    scheduleRun()
  })
}

function install() {
  $('json-input').addEventListener('input', scheduleRun)
  $('filter').addEventListener('input', scheduleRun)
  $('run').addEventListener('click', run)
  $('format').addEventListener('click', () => {
    $('filter').value = '.'
    scheduleRun()
  })
  $('download-result').addEventListener('click', () => {
    const link = $('result-download-link')
    const value = $('result').textContent || ''
    link.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(value)
    link.download = 'jq-result.json'
    link.click()
    setStatus('结果已保存为 jq-result.json')
  })
  $('import-fav').addEventListener('change', async () => {
    const file = $('import-fav').files && $('import-fav').files[0]
    if (!file) return
    try {
      const data = await api('/api/favorites/import', {
        method: 'POST',
        body: JSON.stringify({ text: await file.text() }),
      })
      setStatus(`已导入 ${data.added} 条表达式（来自 ${file.name}）`)
      setError('')
      await loadFavorites()
    } catch (error) {
      setError(error.message)
    }
  })
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('result').textContent)
      setStatus('结果已复制到剪贴板')
    } catch {
      setError('复制失败，请手动选择结果文本')
    }
  })
  $('clear-input').addEventListener('click', () => {
    $('json-input').value = ''
    $('result').textContent = ''
    setError('')
    setStatus('输入已清空')
  })
  $('save-fav').addEventListener('click', saveFavorite)
  $('compare').addEventListener('click', compare)
  $('refresh-history').addEventListener('click', loadHistory)
  $('clear-history').addEventListener('click', async () => {
    await api('/api/history', { method: 'DELETE' })
    await loadHistory()
    setStatus('历史已清空')
  })
  for (const button of document.querySelectorAll('.example')) {
    button.addEventListener('click', () => {
      const example = examples[button.dataset.example]
      $('json-input').value = example.input
      $('filter').value = example.filter
      setStatus(`已载入示例：${button.textContent}`)
      scheduleRun()
    })
  }
  installFileHandlers()
}

install()
loadFavorites()
loadHistory()
// First run: the input is empty, so the backend asks for JSON; fill a sample instead.
$('json-input').value = examples.repo.input
$('filter').value = examples.repo.filter
run()


// Actions for Dopame OS 总管 (declare them in acde.config.jsonc).
actions.handle('run_jq_filter', async (args, call) => {
    if (typeof args.json !== 'string' || typeof args.filter !== 'string') {
        return { error: { code: 'bad_args', message: '缺少 json 或 filter' } }
    }
    const res = await fetch('/api/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: args.json, filter: args.filter }),
        signal: call.signal,
    })
    const data = await res.json()
    return { ok: true, output: { ok: !!data.ok, output: data.output || '', error: data.error || '' } }
})

actions.handle('save_favorite_filter', async (args, call) => {
    if (typeof args.name !== 'string' || typeof args.filter !== 'string') {
        return { error: { code: 'bad_args', message: '缺少 name 或 filter' } }
    }
    const res = await fetch('/api/favorites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: args.name, filter: args.filter }),
        signal: call.signal,
    })
    const data = await res.json()
    if (!data.ok) return { error: { code: 'failed', message: data.error || '保存失败' } }
    await loadFavorites()
    return { ok: true, output: { saved: true } }
})

actions.handle('list_favorite_filters', async (args, call) => {
    const res = await fetch('/api/favorites', { signal: call.signal })
    const data = await res.json()
    return { ok: true, output: { favorites: data.favorites || [] } }
})

actions.handle('load_example_json', async (args, call) => {
    const input = document.getElementById('json-input')
    if (!input) return { error: { code: 'no_page', message: '页面尚未就绪' } }
    input.value = examples.repo.input
    document.getElementById('filter').value = examples.repo.filter
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return { ok: true, output: { loaded: true } }
})
