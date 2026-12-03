#!/usr/bin/env node
/**
 * ecad-viewer-lite 独立服务
 *
 *   node packages/ecad-viewer-lite/server/index.ts --root D:\kicad-projects
 *
 * 职责只有两件事：
 *   1. 托管 dist 静态资源（SPA fallback）
 *   2. 挂上只读文件系统 API（server/fs-api.ts）
 *
 * Node 22.6+ 可直接执行 .ts（类型擦除），本文件不引入任何第三方依赖。
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createApiHandler } from './fs-api.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.resolve(__dirname, '../dist')

interface Args {
  root?: string
  port: number
  host: string
  token?: string
  max_mb: number
  help: boolean
  unknown: string[]
}

function parseArgs(argv: string[]): Args {
  const args: Args = { port: 5174, host: '127.0.0.1', max_mb: 64, help: false, unknown: [] }
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    const value = argv[i + 1]
    switch (key) {
      case '--root':
      case '-r':
        args.root = value
        i++
        break
      case '--port':
      case '-p':
        args.port = Number(value)
        i++
        break
      case '--host':
        args.host = value
        i++
        break
      case '--token':
        args.token = value
        i++
        break
      case '--max-mb':
        args.max_mb = Number(value)
        i++
        break
      case '--help':
      case '-h':
        args.help = true
        break
      default:
        if (key.startsWith('-')) args.unknown.push(key)
        break
    }
  }
  return args
}

const USAGE = `ecad-viewer-lite server

用法：
  node server/index.ts --root <kicad 工程目录> [--port 5174] [--host 127.0.0.1] [--token xxx]

参数：
  --root, -r   必填，要浏览的本机目录（只读）
  --port, -p   端口，默认 5174
  --host       监听地址，默认 127.0.0.1；改成 0.0.0.0 才能被内网访问
  --token      可选，设置后所有 /api/* 都需要 token
  --max-mb     单文件大小上限（MB），默认 64
`

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = decodeURIComponent(url.pathname)

  const candidate = path.resolve(DIST_DIR, `.${pathname}`)
  const inside_dist = candidate === DIST_DIR || candidate.startsWith(DIST_DIR + path.sep)
  const has_ext = path.extname(pathname) !== ''

  const send_file = (file: string) => {
    const stat = fs.statSync(file)
    if (!stat.isFile()) return false
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      // assets 带 hash，可以长缓存；index.html 每次校验
      'Cache-Control': pathname.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    })
    fs.createReadStream(file).pipe(res)
    return true
  }

  if (inside_dist && has_ext && fs.existsSync(candidate)) {
    if (send_file(candidate)) return
  }

  // SPA fallback：只对「无扩展名」的路径回退到 index.html。
  // 带扩展名的一律 404，避免把 index.html 当成 .kicad_sch 返回给前端。
  if (!has_ext) {
    const index_file = path.join(DIST_DIR, 'index.html')
    if (fs.existsSync(index_file)) {
      if (send_file(index_file)) return
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('404 not found')
}

const args = parseArgs(process.argv.slice(2))

if (args.help) {
  process.stdout.write(USAGE)
  process.exit(0)
}

if (args.unknown.length) {
  process.stderr.write(`未知参数: ${args.unknown.join(' ')}\n\n${USAGE}`)
  process.exit(1)
}

if (!args.root) {
  process.stderr.write(`缺少 --root\n\n${USAGE}`)
  process.exit(1)
}

const root_dir = path.resolve(args.root)
if (!fs.existsSync(root_dir) || !fs.statSync(root_dir).isDirectory()) {
  process.stderr.write(`--root 不是一个存在的目录: ${root_dir}\n`)
  process.exit(1)
}

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  process.stderr.write(`没有找到构建产物: ${DIST_DIR}\n请先执行 npm run build\n`)
  process.exit(1)
}

const handle_api = createApiHandler({
  mounts: [{ prefix: '/', dir: root_dir }],
  token: args.token,
  max_bytes: Math.max(1, args.max_mb) * 1024 * 1024,
})

const server = http.createServer((req, res) => {
  void (async () => {
    try {
      if (await handle_api(req, res)) return
      serveStatic(req, res)
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      }
      res.end(`server error: ${(err as Error).message}`)
    }
  })()
})

server.listen(args.port, args.host, () => {
  process.stdout.write(
    [
      '',
      '  ecad-viewer-lite server',
      `  root : ${root_dir}`,
      `  url  : http://${args.host}:${args.port}/`,
      args.token ? `  token: 已启用（API 需带 ?token=）` : '',
      args.host === '0.0.0.0' ? '  注意: 监听 0.0.0.0，同一网络的其他人也能访问这个目录' : '',
      '',
    ]
      .filter(Boolean)
      .join('\n') + '\n',
  )
})