/**
 * 只读文件系统 API
 *
 * 不依赖任何 http 框架：导出的 handle 接 (req, res)，返回 true 表示这个请求
 * 已经被处理掉了。这样同一份逻辑可以被
 *   - 独立服务（server/index.ts）
 *   - Vite dev / preview 中间件
 * 复用，开发与生产行为保持一致。
 *
 * 路由：
 *   GET /api/health                   → { ok, mounts, version }
 *   GET /api/list?dir=/a             → 列一层目录（只含目录 + 白名单文件）
 *   GET /api/file?path=/a/b.kicad_sch → 文件文本（支持 ETag / gzip）
 */

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { is_allowed_file, kind_of, locate, normalize_api_path, type Mount } from './root-guard.ts'

export interface ApiOptions {
  mounts: Mount[]
  /** 设置后所有 /api/* 需要 token（?token= 或 Authorization: Bearer） */
  token?: string
  /** 单文件大小上限，默认 64MB */
  max_bytes?: number
}

export interface DirEntry {
  name: string
  path: string
  type: 'dir' | 'file'
  kind?: ReturnType<typeof kind_of>
  size?: number
  mtime?: number
}

const MIME_TEXT = 'text/plain; charset=utf-8'

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

function readToken(req: IncomingMessage, url: URL): string | null {
  const query = url.searchParams.get('token')
  if (query) return query
  const header = req.headers.authorization
  if (header && header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim()
  return null
}

/** 列出目录一层内容 */
async function listDir(opts: ApiOptions, api_dir: string) {
  const normalized = normalize_api_path(api_dir)
  if (normalized === null) return { status: 400, body: { error: 'invalid path' } }

  // 只有一个根挂载点时，根目录就是它的内容，不再套一层虚拟目录
  const is_virtual_root = normalized === '/' && !opts.mounts.some((m) => m.prefix === '/')
  if (is_virtual_root) {
    const entries: DirEntry[] = opts.mounts.map((m) => ({
      name: m.prefix.replace(/^\//, ''),
      path: m.prefix,
      type: 'dir',
    }))
    return { status: 200, body: { dir: '/', parent: null, entries } }
  }

  const located = locate(opts.mounts, normalized)
  if (!located) return { status: 403, body: { error: 'outside of root' } }

  let items: fs.Dirent[]
  try {
    items = await fsp.readdir(located.abs, { withFileTypes: true })
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { status: 404, body: { error: 'not found' } }
    if (code === 'EACCES' || code === 'EPERM') return { status: 403, body: { error: 'permission denied' } }
    return { status: 500, body: { error: (e as Error).message } }
  }

  const dir_entries: DirEntry[] = []
  for (const item of items) {
    if (item.name.startsWith('.')) continue
    const child_api = `${normalized === '/' ? '' : normalized}/${item.name}`
    if (item.isDirectory()) {
      dir_entries.push({ name: item.name, path: child_api, type: 'dir' })
      continue
    }
    if (!item.isFile() || !is_allowed_file(item.name)) continue
    const stat = await fsp.stat(path.join(located.abs, item.name)).catch(() => null)
    dir_entries.push({
      name: item.name,
      path: child_api,
      type: 'file',
      kind: kind_of(item.name),
      size: stat?.size,
      mtime: stat?.mtimeMs,
    })
  }

  // 目录优先，同类型按名称排序
  dir_entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-CN')
  })

  const parent = normalized === '/' ? null : normalized.replace(/\/[^/]+$/, '') || '/'
  return { status: 200, body: { dir: normalized, parent, entries: dir_entries } }
}

/** 读取文件内容 */
async function readFile(opts: ApiOptions, req: IncomingMessage, res: ServerResponse, api_path: string) {
  const normalized = normalize_api_path(api_path)
  if (normalized === null) return sendJson(res, 400, { error: 'invalid path' })

  const located = locate(opts.mounts, normalized)
  if (!located) return sendJson(res, 403, { error: 'outside of root' })
  if (!is_allowed_file(located.abs)) return sendJson(res, 403, { error: 'unsupported file type' })

  let stat: fs.Stats
  try {
    stat = await fsp.stat(located.abs)
  } catch {
    return sendJson(res, 404, { error: 'not found' })
  }
  if (!stat.isFile()) return sendJson(res, 400, { error: 'not a file' })

  const max_bytes = opts.max_bytes ?? 64 * 1024 * 1024
  if (stat.size > max_bytes) {
    return sendJson(res, 413, { error: `file too large (${stat.size} > ${max_bytes})` })
  }

  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag })
    res.end()
    return
  }

  let text: Buffer
  try {
    text = await fsp.readFile(located.abs)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return sendJson(res, code === 'EACCES' ? 403 : 500, { error: (e as Error).message })
  }

  const accept = String(req.headers['accept-encoding'] ?? '')
  const use_gzip = text.length > 1024 && /\bgzip\b/i.test(accept)
  const body = use_gzip ? zlib.gzipSync(text) : text

  res.writeHead(200, {
    'Content-Type': MIME_TEXT,
    'Content-Length': body.length,
    ETag: etag,
    'Cache-Control': 'no-cache',
    ...(use_gzip ? { 'Content-Encoding': 'gzip' } : {}),
  })
  res.end(body)
}

/**
 * 返回一个处理函数：命中 /api/* 返回 true，否则返回 false 交给后续中间件。
 */
export function createApiHandler(opts: ApiOptions) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith('/api/')) return false

    if (opts.token && readToken(req, url) !== opts.token) {
      sendJson(res, 401, { error: 'unauthorized', hint: 'append ?token=... to the API request' })
      return true
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'method not allowed' })
      return true
    }

    if (url.pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        mounts: opts.mounts.map((m) => ({ prefix: m.prefix, dir: m.dir })),
      })
      return true
    }

    if (url.pathname === '/api/list') {
      const result = await listDir(opts, url.searchParams.get('dir') ?? '/')
      sendJson(res, result.status, result.body)
      return true
    }

    if (url.pathname === '/api/file') {
      const target = url.searchParams.get('path')
      if (!target) {
        sendJson(res, 400, { error: 'missing path' })
        return true
      }
      await readFile(opts, req, res, target)
      return true
    }

    sendJson(res, 404, { error: 'unknown api' })
    return true
  }
}