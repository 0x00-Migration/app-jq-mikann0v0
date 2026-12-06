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
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const MAX_INPUT = 8 * 1024 * 1024
const MAX_OUTPUT = 4 * 1024 * 1024
const MAX_ERROR = 256 * 1024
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
  return [
    join(here, '..', 'web', 'bin'),
    join(here, '..', 'public', 'bin'),
    join(here, 'public', 'bin'),
  ]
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
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`
    try {
      copyFileSync(src, tmp)
      chmodSync(tmp, 0o755)
      renameSync(tmp, dest)
    } catch (e) {
      try { unlinkSync(tmp) } catch {}
      throw e
    }
  } else {
    chmodSync(dest, 0o755)
  }
  cachedBinary = dest
  return dest
}

function runJq(input: string, filter: string): Promise<RunResult> {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(jqBinary(), ['--', filter], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { LC_ALL: 'C.UTF-8' },
      })
    } catch (error) {
      resolve({ ok: false, output: '', error: String(error), code: null })
      return
    }
    let output = ''
    let error = ''
    let killedByTimeout = false
    let killedByLimit = false
    let settled = false
    const finish = (res: RunResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(res)
    }
    const timer = setTimeout(() => {
      killedByTimeout = true
      try { child.kill('SIGKILL') } catch {}
    }, RUN_TIMEOUT_MS)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (killedByLimit) return
      output += chunk
      if (output.length > MAX_OUTPUT) {
        killedByLimit = true
        output = ''
        try { child.kill('SIGKILL') } catch {}
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      if (error.length < MAX_ERROR) {
        error += chunk.slice(0, MAX_ERROR - error.length)
      }
    })
    child.stdin.on('error', () => {
      // Ignore EPIPE when jq exits before consuming large stdin.
    })
    child.on('error', (e) => {
      finish({ ok: false, output: '', error: String(e), code: null })
    })
    child.on('close', (code) => {
      if (killedByLimit) {
        finish({
          ok: false,
          output: '',
          error: '输出过大（超过 4 MiB 限制），已中止执行',
          code,
        })
        return
      }
      if (killedByTimeout) {
        error += '\n表达式执行超时（5 秒）'
      }
      finish({
        ok: code === 0 && !killedByTimeout,
        output,
        error: error.trim(),
        code,
      })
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
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
    renameSync(tmp, path)
  } catch (e) {
    try { unlinkSync(tmp) } catch {}
    throw e
  }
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

function text(
  body: string,
  contentType = 'text/plain; charset=utf-8',
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(body, { headers: { 'content-type': contentType, ...extraHeaders } })
}

function checkFilter(filter: unknown): string | null {
  if (typeof filter !== 'string') return '表达式必须是字符串'
  if (filter.trim() === '') return '请输入 jq 表达式'
  if (filter.length > 2000) return '表达式过长（最多 2000 字符）'
  return null
}

async function readJsonBody<T>(request: Request): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  try {
    const parsed = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: json({ ok: false, error: '请求体必须是 JSON 对象' }, 400) }
    }
    return { ok: true, data: parsed as T }
  } catch {
    return { ok: false, response: json({ ok: false, error: '请求体不是合法的 JSON' }, 400) }
  }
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
        jqBinary()
        return json({ ok: true, binary: binaryName(), version: 'jq-1.7.1' })
      }

      if (path === '/api/run' && method === 'POST') {
        const parsed = await readJsonBody<{ input?: unknown; filter?: unknown; recordHistory?: unknown }>(request)
        if (!parsed.ok) return parsed.response
        const body = parsed.data
        const badInput = checkInput(body.input)
        if (badInput) return json({ ok: false, error: badInput }, 400)
        const input = body.input as string
        const filter = (body.filter ?? '.') as unknown
        const badFilter = checkFilter(filter)
        if (badFilter) return json({ ok: false, error: badFilter }, 400)
        const filterStr = filter as string
        const result = await runJq(input, filterStr)
        if (body.recordHistory !== false && (result.ok || result.error)) {
          recordHistory({
            ts: new Date().toISOString(),
            filter: filterStr,
            inputPreview: input.slice(0, 120),
            outputPreview: result.output.slice(0, 120) || result.error.slice(0, 120),
            ok: result.ok,
          })
        }
        return json(result)
      }

      // New feature: run several filters over the same input and compare side by side.
      if (path === '/api/compare' && method === 'POST') {
        const parsed = await readJsonBody<{ input?: unknown; filters?: unknown }>(request)
        if (!parsed.ok) return parsed.response
        const body = parsed.data
        const badInput = checkInput(body.input)
        if (badInput) return json({ ok: false, error: badInput }, 400)
        const filters = Array.isArray(body.filters) ? (body.filters as unknown[]) : []
        if (filters.length === 0 || filters.length > 12) {
          return json({ ok: false, error: '请输入 1 到 12 条表达式，每行一条' }, 400)
        }
        const input = body.input as string
        const results = await Promise.all(
          filters.map(async (filter) => {
            const badFilter = checkFilter(filter)
            if (badFilter) {
              return { filter: String(filter), ok: false, output: '', error: badFilter }
            }
            const r = await runJq(input, filter as string)
            return { filter, ok: r.ok, output: r.output, error: r.error }
          }),
        )
        return json({ ok: true, results })
      }

      if (path === '/api/favorites' && method === 'GET') {
        return json({ ok: true, favorites: loadFavorites() })
      }

      if (path === '/api/favorites' && method === 'POST') {
        const parsed = await readJsonBody<{ name?: unknown; filter?: unknown }>(request)
        if (!parsed.ok) return parsed.response
        const body = parsed.data
        const badFilter = checkFilter(body.filter)
        if (badFilter) return json({ ok: false, error: badFilter }, 400)
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        if (!name) return json({ ok: false, error: '请给表达式起个名字' }, 400)
        if (name.length > 120) return json({ ok: false, error: '名称过长（最多 120 字符）' }, 400)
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
        const parsed = await readJsonBody<{ text?: unknown }>(request)
        if (!parsed.ok) return parsed.response
        const body = parsed.data
        if (typeof body.text !== 'string' || body.text.trim() === '') {
          return json({ ok: false, error: '请选择要导入的 JSON 文件' }, 400)
        }
        if (body.text.length > 1024 * 1024) {
          return json({ ok: false, error: '导入文件过大（最多 1 MiB）' }, 400)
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
        for (const item of incoming.slice(0, 500)) {
          if (!item || typeof item !== 'object') continue
          const record = item as { name?: unknown; filter?: unknown }
          const name = typeof record.name === 'string' ? record.name.trim() : ''
          const filter = typeof record.filter === 'string' ? record.filter : ''
          if (!name || name.length > 120 || checkFilter(filter)) continue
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
        return text(
          JSON.stringify(loadFavorites(), null, 2),
          'application/json; charset=utf-8',
          { 'content-disposition': 'attachment; filename="jq-favorites.json"' },
        )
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
