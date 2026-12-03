/**
 * 文件加载器 —— 前端只跟后端的只读文件 API 打交道
 *
 *   GET /api/list?dir=/a        → 列一层目录
 *   GET /api/file?path=/a/b.sch → 文件文本
 *
 * 后端由 server/index.ts 提供（生产）或 Vite 中间件提供（dev / preview），
 * 三者共用同一份 handler，行为一致。
 */

/** 内网部署时可以把 token 写在页面 URL 上，之后所有 API 请求自动带上 */
const TOKEN = typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('token') ?? '')

function apiUrl(path_with_query: string): string {
  if (!TOKEN) return `/api${path_with_query}`
  const sep = path_with_query.includes('?') ? '&' : '?'
  return `/api${path_with_query}${sep}token=${encodeURIComponent(TOKEN)}`
}

export type FileKind = 'pro' | 'sch' | 'pcb' | 'sym' | 'mod'

export interface DirEntry {
  name: string
  /** API 路径，可直接传给 loadFileText */
  path: string
  type: 'dir' | 'file'
  kind?: FileKind | null
  size?: number
  mtime?: number
}

export interface DirListing {
  dir: string
  parent: string | null
  entries: DirEntry[]
}

/** 列一层目录 */
export async function listDir(dir: string): Promise<DirListing> {
  const res = await fetch(apiUrl(`/list?dir=${encodeURIComponent(dir)}`), { cache: 'no-store' })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`列出目录失败 ${dir}: HTTP ${res.status}${detail ? ` ${detail}` : ''}`)
  }
  return (await res.json()) as DirListing
}

/** 加载单个文件的文本内容 */
export async function loadFileText(urlPath: string): Promise<string> {
  const res = await fetch(apiUrl(`/file?path=${encodeURIComponent(urlPath)}`))
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`Failed to load ${urlPath}: HTTP ${res.status}${detail ? ` ${detail}` : ''}`)
  }
  return res.text()
}

/** 枚举目录下的 .kicad_* 文件（供 kicad-project 递归使用） */
export async function listKicadFiles(dirUrl: string): Promise<string[]> {
  try {
    const listing = await listDir(dirUrl)
    return listing.entries.filter((e) => e.type === 'file').map((e) => e.path)
  } catch {
    return []
  }
}

/** 从文件 URL 路径推导目录路径 */
export function dirOf(urlPath: string): string {
  const idx = urlPath.lastIndexOf('/')
  return idx >= 0 ? urlPath.slice(0, idx) : ''
}

/** 从入口文件推导项目名（不带扩展名的主文件名） */
export function projectBaseName(entryUrl: string): string {
  const name = entryUrl.split('/').pop() ?? ''
  return name.replace(/\.kicad_(pro|sch|pcb)$/i, '')
}

/** 根据入口 .kicad_sch URL 推导同级 .kicad_pro URL（KiCad 命名约定） */
export function guessProUrlFromEntry(entryUrl: string): string | null {
  const dir = dirOf(entryUrl)
  const base = projectBaseName(entryUrl)
  if (!dir || !base) return null
  return `${dir}/${base}.kicad_pro`
}