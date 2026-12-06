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

async function run(opts = {}) {
  const { recordHistory = true } = opts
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
      body: JSON.stringify({ input, filter, recordHistory }),
    })
    $('result').textContent = data.output || ''
    setStatus(`执行成功（退出码 ${data.code}）`)
  } catch (error) {
    $('result').textContent = ''
    setError(error.message)
    setStatus('执行失败')
  } finally {
    running = false
    if (pendingRun) {
      pendingRun = false
      runTimer = setTimeout(() => run(), 0)
    }
  }
}

function scheduleRun() {
  clearTimeout(runTimer)
  runTimer = setTimeout(() => run(), 300)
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
      const btnGroup = document.createElement('div')
      btnGroup.className = 'row'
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
      let disarmTimer = null
      remove.onclick = async () => {
        // confirm() is always false in the Dopame runtime: use a two-step button.
        if (!armed) {
          armed = true
          remove.textContent = '再点一次确认'
          remove.setAttribute('aria-label', `再点一次确认删除 ${fav.name}`)
          disarmTimer = setTimeout(() => {
            armed = false
            remove.textContent = '删除'
            remove.setAttribute('aria-label', `删除表达式 ${fav.name}`)
          }, 4000)
          return
        }
        clearTimeout(disarmTimer)
        try {
          await api('/api/favorites?name=' + encodeURIComponent(fav.name), { method: 'DELETE' })
          setStatus(`已删除：${fav.name}`)
          setError('')
          await loadFavorites()
        } catch (error) {
          armed = false
          remove.textContent = '删除'
          remove.setAttribute('aria-label', `删除表达式 ${fav.name}`)
          setError(error.message)
        }
      }
      btnGroup.append(apply, remove)
      li.append(info, btnGroup)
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
    setError('')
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
    try {
      if (file.size > 8 * 1024 * 1024) {
        setError('JSON 文件过大（最多 8 MiB）')
        return
      }
      $('json-input').value = await file.text()
      setError('')
      setStatus(`已打开：${file.name}`)
      scheduleRun()
    } catch (error) {
      setError(`读取文件失败：${error.message}`)
    } finally {
      fileInput.value = ''
    }
  })
  addEventListener('dragover', (event) => event.preventDefault())
  addEventListener('drop', async (event) => {
    event.preventDefault()
    const file = event.dataTransfer?.files?.[0]
    if (!file) return
    try {
      if (file.size > 8 * 1024 * 1024) {
        setError('JSON 文件过大（最多 8 MiB）')
        return
      }
      $('json-input').value = await file.text()
      setError('')
      setStatus(`已拖入：${file.name}`)
      scheduleRun()
    } catch (error) {
      setError(`读取文件失败：${error.message}`)
    }
  })
}

function install() {
  $('json-input').addEventListener('input', scheduleRun)
  $('filter').addEventListener('input', scheduleRun)
  $('run').addEventListener('click', () => {
    clearTimeout(runTimer)
    run()
  })
  $('format').addEventListener('click', () => {
    $('filter').value = '.'
    clearTimeout(runTimer)
    run()
  })
  $('download-result').addEventListener('click', () => {
    const link = $('result-download-link')
    const value = $('result').textContent || ''
    if (!value) {
      setError('当前没有可下载的结果')
      return
    }
    link.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(value)
    link.download = 'jq-result.json'
    link.click()
    setError('')
    setStatus('结果已保存为 jq-result.json')
  })
  $('import-fav').addEventListener('change', async () => {
    const input = $('import-fav')
    const file = input.files && input.files[0]
    if (!file) return
    try {
      if (file.size > 1024 * 1024) {
        setError('导入文件过大（最多 1 MiB）')
        return
      }
      const data = await api('/api/favorites/import', {
        method: 'POST',
        body: JSON.stringify({ text: await file.text() }),
      })
      setStatus(`已导入 ${data.added} 条表达式（来自 ${file.name}）`)
      setError('')
      await loadFavorites()
    } catch (error) {
      setError(error.message)
    } finally {
      input.value = ''
    }
  })
  $('copy').addEventListener('click', async () => {
    const value = $('result').textContent || ''
    if (!value) {
      setError('当前没有可复制的结果')
      return
    }
    try {
      await navigator.clipboard.writeText(value)
      setError('')
      setStatus('结果已复制到剪贴板')
    } catch {
      setError('复制失败，请手动选择结果文本')
    }
  })
  $('clear-input').addEventListener('click', () => {
    clearTimeout(runTimer)
    pendingRun = false
    $('json-input').value = ''
    $('result').textContent = ''
    setError('')
    setStatus('输入已清空')
  })
  $('save-fav').addEventListener('click', saveFavorite)
  $('compare').addEventListener('click', compare)
  $('refresh-history').addEventListener('click', loadHistory)
  $('clear-history').addEventListener('click', async () => {
    try {
      await api('/api/history', { method: 'DELETE' })
      await loadHistory()
      setError('')
      setStatus('历史已清空')
    } catch (error) {
      setError(error.message)
    }
  })
  for (const button of document.querySelectorAll('.example')) {
    button.addEventListener('click', () => {
      const example = examples[button.dataset.example]
      $('json-input').value = example.input
      $('filter').value = example.filter
      setStatus(`已载入示例：${button.textContent}`)
      clearTimeout(runTimer)
      run()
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
run({ recordHistory: false })


// Actions for Dopame OS 总管 (declare them in acde.config.jsonc).
function actionFailure(e) {
    return { error: { code: 'failed', message: e instanceof Error ? e.message : String(e) } }
}

actions.handle('run_jq_filter', async (args, call) => {
    const a = args && typeof args === 'object' ? args : {}
    if (typeof a.json !== 'string' || typeof a.filter !== 'string') {
        return { error: { code: 'bad_args', message: '缺少 json 或 filter' } }
    }
    try {
        const res = await fetch('/api/run', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ input: a.json, filter: a.filter, recordHistory: false }),
            signal: call?.signal,
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok && data.ok === undefined) {
            return { error: { code: 'failed', message: data.error || `请求失败：${res.status}` } }
        }
        return { ok: true, output: { ok: !!data.ok, output: data.output || '', error: data.error || '' } }
    } catch (e) {
        return actionFailure(e)
    }
})

actions.handle('save_favorite_filter', async (args, call) => {
    const a = args && typeof args === 'object' ? args : {}
    if (typeof a.name !== 'string' || typeof a.filter !== 'string') {
        return { error: { code: 'bad_args', message: '缺少 name 或 filter' } }
    }
    try {
        const res = await fetch('/api/favorites', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: a.name, filter: a.filter }),
            signal: call?.signal,
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.ok) return { error: { code: 'failed', message: data.error || '保存失败' } }
        await loadFavorites()
        return { ok: true, output: { saved: true } }
    } catch (e) {
        return actionFailure(e)
    }
})

actions.handle('list_favorite_filters', async (args, call) => {
    try {
        const res = await fetch('/api/favorites', { signal: call?.signal })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || data.ok === false) {
            return { error: { code: 'failed', message: data.error || '读取收藏失败' } }
        }
        return { ok: true, output: { favorites: Array.isArray(data.favorites) ? data.favorites : [] } }
    } catch (e) {
        return actionFailure(e)
    }
})

actions.handle('load_example_json', async () => {
    const input = document.getElementById('json-input')
    const filter = document.getElementById('filter')
    if (!input || !filter) return { error: { code: 'no_page', message: '页面尚未就绪' } }
    clearTimeout(runTimer)
    input.value = examples.repo.input
    filter.value = examples.repo.filter
    await run({ recordHistory: false })
    return { ok: true, output: { loaded: true } }
})
