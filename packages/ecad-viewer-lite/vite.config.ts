import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import http from 'node:http'

import { createApiHandler } from './server/fs-api.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** 开发期可浏览的两个目录，挂成两个虚拟前缀，供工程选择器逐层浏览 */
const API_MOUNTS = [
  { prefix: '/test-demos', dir: path.resolve(__dirname, '../kicad-parser/tests/demos') },
  { prefix: '/demos', dir: path.resolve(__dirname, '../ecad-viewer-app/static/demos') },
]

// 多个 demo 目录映射
// /demos/*         → ecad-viewer-app/static/demos/*
// /test-demos/*    → kicad-parser/tests/demos/*
const DEMO_ROOTS: Array<{ prefix: string; dir: string }> = [
  {
    prefix: '/demos/',
    dir: path.resolve(__dirname, '../ecad-viewer-app/static/demos'),
  },
  {
    prefix: '/test-demos/',
    dir: path.resolve(__dirname, '../kicad-parser/tests/demos'),
  },
]

/** 根据请求路径找对应的 demo 根目录 */
function findDemoRoot(reqPath: string): { root: (typeof DEMO_ROOTS)[number]; relPath: string } | null {
  for (const root of DEMO_ROOTS) {
    if (reqPath.startsWith(root.prefix)) {
      return { root, relPath: decodeURIComponent(reqPath.slice(root.prefix.length).split('?')[0]) }
    }
  }
  return null
}

function devKicadPlugin() {
  const mimeMap: Record<string, string> = {
    '.kicad_sch': 'text/plain',
    '.kicad_pcb': 'text/plain',
    '.kicad_pro': 'text/plain',
    '.kicad_sym': 'text/plain',
    '.kicad_mod': 'text/plain',
  }

  const handleList = (reqUrl: string, res: http.ServerResponse) => {
    const url = new URL(reqUrl, 'http://localhost')
    const dir = url.searchParams.get('dir') ?? ''
    const match = findDemoRoot(dir + '/dummy') // 加 dummy 避免尾部 / 匹配问题
    if (!match) {
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'unknown demo dir' }))
      return
    }
    const absDir = path.join(match.root.dir, match.relPath.replace(/\/dummy$/, '').replace(/^\//, ''))
    if (!fs.existsSync(absDir)) {
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'dir not found' }))
      return
    }
    const entries = fs.readdirSync(absDir, { withFileTypes: true })
    const files = entries
      .filter((e) => e.isFile() && /\.kicad_(pro|sch|pcb)$/i.test(e.name))
      .map((e) => `${dir.replace(/\/+$/, '')}/${e.name}`.replace(/\/+/g, '/'))
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ files }))
  }

  const handleFile = (reqPath: string, res: http.ServerResponse): boolean => {
    const match = findDemoRoot(reqPath)
    if (!match) return false

    const abs = path.join(match.root.dir, match.relPath)
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      res.statusCode = 404
      res.end('not found')
      return true
    }

    const ext = path.extname(abs).toLowerCase()
    res.setHeader('Content-Type', mimeMap[ext] ?? 'text/plain; charset=utf-8')
    fs.createReadStream(abs).pipe(res)
    return true
  }

  return {
    name: 'dev-kicad-demos',
    configureServer(server: { middlewares: { use: (fn: (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        if (!req.url) return next()
        if (req.url.startsWith('/__list')) {
          handleList(req.url, res)
          return
        }
        if (handleFile(req.url, res)) return
        next()
      })
    },
  }
}

/**
 * 同一套只读文件 API 同时挂到 dev server 和 preview server 上，
 * 保证 `npm run dev` / `vite preview` / 独立 Node 服务三者行为一致。
 */
function fsApiPlugin() {
  const handle = createApiHandler({ mounts: API_MOUNTS })

  type Middlewares = {
    use: (
      fn: (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void,
    ) => void
  }

  const attach = (middlewares: Middlewares) => {
    middlewares.use((req, res, next) => {
      void handle(req, res)
        .then((handled) => {
          if (!handled) next()
        })
        .catch((err: unknown) => {
          if (!res.headersSent) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          }
          res.end(`api error: ${(err as Error).message}`)
        })
    })
  }

  return {
    name: 'ecad-lite-fs-api',
    configureServer(server: { middlewares: Middlewares }) {
      attach(server.middlewares)
    },
    configurePreviewServer(server: { middlewares: Middlewares }) {
      attach(server.middlewares)
    },
  }
}

export default defineConfig({
  plugins: [react(), devKicadPlugin(), fsApiPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    cors: true,
  },
})
