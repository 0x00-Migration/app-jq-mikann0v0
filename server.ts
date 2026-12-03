// jq for Dopame OS — thin Bun/Node backend.
// The original jq program is shipped as a static binary under public/bin/
// and started as a child process. No TCP port is opened: acdev turns
// listen(3000) into a private AF_UNIX socket, and the page calls /api/*.

import { spawn } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const MAX_INPUT = 8 * 1024 * 1024
const RUN_TIMEOUT_MS = 5000

type RunResult = {
  ok: boolean
  output: string
  error: string
  code: number | null
}

type Favorite = { name: string; filter: string; createdAt: string }
type HistoryItem = {
  ts: string
  filter: string
  inputPreview: string
  outputPreview: string
  ok: boolean
}

function dataDir(): string {
  return (
    process.env.ACDE_APP_DATA || join(homedir(), '.local', 'share', 'acde', 'apps', 'jq')
  )
}

function assetDirs(): string[] {
  // In a built package, public/ becomes web/. When running from source it is public/.
  return [join(here, '..', 'web', 'bin'), join(here, '..', 'public', 'bin')]
}

let cachedBinary: string | null = null

function binaryName(): string {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'jq-macos-arm64' : 'jq-macos-amd64'
  }
  return process.arch === 'arm64' ? 'jq-linux-arm64' : 'jq-linux-amd64'
}

function jqBinary(): string {
  if (cachedBinary && existsSync(cachedBinary)) return cachedBinary
  const name = binaryName()
  const dir = dataDir()
  mkdirSync(dir, { recursive: true })
  const dest = join(dir, name)
  const src = assetDirs()
    .map((d) => join(d, name))
    .find((p) => existsSync(p))
  if (!src) throw new Error(`随包 jq 程序缺失：${name}。请检查安装包中的 public/bin/`)
  if (!existsSync(dest) || statSync(dest).size !== statSync(src).size) {
    copyFileSync(src, dest)
  }
  chmodSync(dest, 0o755)
  cachedBinary = dest
  return dest
}

function runJq(input: string, filter: string): Promise<RunResult> {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(jqBinary(), [filter], { stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ ok: false, output: '', error: String(error), code: null })
      return
    }
    let output = ''
    let error = ''
    let killedByTimeout = false
    const timer = setTimeout(() => {
      killedByTimeout = true
      child.kill()
    }, RUN_TIMEOUT_MS)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.length > MAX_INPUT * 4) child.kill()
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      error += chunk
    })
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ ok: false, output: '', error: String(e), code: null })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (killedByTimeout) error += '\n表达式执行超时（5 秒）'
      resolve({ ok: code === 0, output, error: error.trim(), code })
    })
    // Bun's child.stdin is a writer without setEncoding; end() accepts a string.
    child.stdin.end(input)
  })
}

function favoritesFile(): string {
  return join(dataDir(), 'favorites.json')
}

function historyFile(): string {
  return join(dataDir(), 'history.json')
}

function loadJson<T>(path: string, fallback: T): T {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    return parsed as T
  } catch {
    return fallback
  }
}

function saveJson(path: string, value: unknown): void {
  mkdirSync(dataDir(), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2), 'utf8')
}

function loadFavorites(): Favorite[] {
  const list = loadJson<Favorite[]>(favoritesFile(), [])
  return Array.isArray(list) ? list : []
}

function loadHistory(): HistoryItem[] {
  const list = loadJson<HistoryItem[]>(historyFile(), [])
  return Array.isArray(list) ? list : []
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function text(body: string, contentType = 'text/plain; charset=utf-8'): Response {
  return new Response(body, { headers: { 'content-type': contentType } })
}

function checkFilter(filter: string): string | null {
  if (typeof filter !== 'string') return '表达式必须是字符串'
  if (filter.trim() === '') return '请输入 jq 表达式'
  if (filter.length > 2000) return '表达式过长（最多 2000 字符）'
  if (filter.trimStart().startsWith('-')) return '表达式不能以 - 开头（会被当作命令行选项）'
  return null
}

function checkInput(input: unknown): string | null {
  if (typeof input !== 'string') return 'JSON 必须是文本'
  if (input.length > MAX_INPUT) return 'JSON 过大（最多 8 MiB）'
  if (input.trim() === '') return '请先粘贴或打开一份 JSON'
  return null
}

function recordHistory(item: HistoryItem): void {
  const list = loadHistory()
  list.unshift(item)
  saveJson(historyFile(), list.slice(0, 20))
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    const method = request.method

    try {
      if (path === '/api/health' && method === 'GET') {
        return json({ ok: true, binary: binaryName(), version: 'jq-1.7.1' })
      }

      if (path === '/api/run' && method === 'POST') {
        const body = (await request.json()) as { input?: unknown; filter?: unknown }
        const badInput = checkInput(body.input)
        if (badInput) return json({ ok: false, error: badInput }, 400)
        const input = body.input as string
        const filter = (body.filter ?? '.') as string
        const badFilter = checkFilter(filter)
        if (badFilter) return json({ ok: false, error: badFilter }, 400)
        const result = await runJq(input, filter)
        if (result.ok || result.error) {
          recordHistory({
            ts: new Date().toISOString(),
            filter,
            inputPreview: input.slice(0, 120),
            outputPreview: result.output.slice(0, 120) || result.error.slice(0, 120),
            ok: result.ok,
          })
        }
        return json(result)
      }

      // New feature: run several filters over the same input and compare side by side.
      if (path === '/api/compare' && method === 'POST') {
        const body = (await request.json()) as { input?: unknown; filters?: unknown }
        const badInput = checkInput(body.input)
        if (badInput) return json({ ok: false, error: badInput }, 400)
        const filters = Array.isArray(body.filters) ? (body.filters as unknown[]) : []
        if (filters.length === 0 || filters.length > 12) {
          return json({ ok: false, error: '请输入 1 到 12 条表达式，每行一条' }, 400)
        }
        const results = []
        for (const filter of filters) {
          const badFilter = checkFilter(filter)
          if (badFilter) {
            results.push({ filter: String(filter), ok: false, output: '', error: badFilter })
            continue
          }
          const r = await runJq(body.input as string, filter as string)
          results.push({ filter, ok: r.ok, output: r.output, error: r.error })
        }
        return json({ ok: true, results })
      }

      if (path === '/api/favorites' && method === 'GET') {
        return json({ ok: true, favorites: loadFavorites() })
      }

      if (path === '/api/favorites' && method === 'POST') {
        const body = (await request.json()) as { name?: unknown; filter?: unknown }
        const badFilter = checkFilter(body.filter)
        if (badFilter) return json({ ok: false, error: badFilter }, 400)
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        if (!name) return json({ ok: false, error: '请给表达式起个名字' }, 400)
        const favorites = loadFavorites()
        const existing = favorites.findIndex((f) => f.name === name)
        const item: Favorite = {
          name,
          filter: body.filter as string,
          createdAt: new Date().toISOString(),
        }
        if (existing >= 0) favorites[existing] = item
        else favorites.push(item)
        saveJson(favoritesFile(), favorites)
        return json({ ok: true, favorites })
      }

      // New feature: import saved expressions from a JSON file.
      if (path === '/api/favorites/import' && method === 'POST') {
        const body = (await request.json()) as { text?: unknown }
        if (typeof body.text !== 'string' || body.text.trim() === '') {
          return json({ ok: false, error: '请选择要导入的 JSON 文件' }, 400)
        }
        let incoming: unknown
        try {
          incoming = JSON.parse(body.text)
        } catch {
          return json({ ok: false, error: '文件不是合法的 JSON' }, 400)
        }
        if (!Array.isArray(incoming)) {
          return json({ ok: false, error: 'JSON 顶层必须是数组' }, 400)
        }
        const favorites = loadFavorites()
        let added = 0
        for (const item of incoming) {
          if (!item || typeof item !== 'object') continue
          const record = item as { name?: unknown; filter?: unknown }
          const name = typeof record.name === 'string' ? record.name.trim() : ''
          const filter = typeof record.filter === 'string' ? record.filter : ''
          if (!name || checkFilter(filter)) continue
          const existing = favorites.findIndex((f) => f.name === name)
          const favorite: Favorite = { name, filter, createdAt: new Date().toISOString() }
          if (existing >= 0) favorites[existing] = favorite
          else favorites.push(favorite)
          added++
        }
        saveJson(favoritesFile(), favorites)
        return json({ ok: true, added, favorites })
      }

      if (path === '/api/favorites' && method === 'DELETE') {
        const name = url.searchParams.get('name') || ''
        const favorites = loadFavorites().filter((f) => f.name !== name)
        saveJson(favoritesFile(), favorites)
        return json({ ok: true, favorites })
      }

      // New feature: export the saved expressions as a JSON file.
      if (path === '/api/favorites/export' && method === 'GET') {
        return text(JSON.stringify(loadFavorites(), null, 2), 'application/json; charset=utf-8')
      }

      if (path === '/api/history' && method === 'GET') {
        return json({ ok: true, history: loadHistory() })
      }

      if (path === '/api/history' && method === 'DELETE') {
        saveJson(historyFile(), [])
        return json({ ok: true, history: [] })
      }

      return json({ ok: false, error: `unknown endpoint: ${method} ${path}` }, 404)
    } catch (error) {
      return json({ ok: false, error: String(error) }, 500)
    }
  },
}
