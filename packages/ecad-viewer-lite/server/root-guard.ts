/**
 * 文件系统访问的边界守卫
 *
 * 设计要点：
 *   - 前端只传「API 路径」（形如 /bom_1/bom_1.kicad_sch），永远不传绝对路径
 *   - API 路径先归一化，出现 `..` 直接拒绝（不做“解析后判断”，少一类绕过）
 *   - 归一化后的路径必须落在某个挂载点（mount）的目录之内
 *   - 只有白名单扩展名可读
 */

import path from 'node:path'

/** 一个虚拟挂载点：API 路径前缀 → 本机目录 */
export interface Mount {
  /** 形如 `/` 或 `/demos`，不带末尾斜杠 */
  prefix: string
  /** 本机绝对目录 */
  dir: string
}

/** 允许读取的扩展名 */
const ALLOWED_EXT = new Set(['.kicad_pro', '.kicad_sch', '.kicad_pcb', '.kicad_sym', '.kicad_mod'])

export type FileKind = 'pro' | 'sch' | 'pcb' | 'sym' | 'mod'

export function is_allowed_file(name: string): boolean {
  return ALLOWED_EXT.has(path.extname(name).toLowerCase())
}

export function kind_of(name: string): FileKind | null {
  const ext = path.extname(name).toLowerCase()
  switch (ext) {
    case '.kicad_pro':
      return 'pro'
    case '.kicad_sch':
      return 'sch'
    case '.kicad_pcb':
      return 'pcb'
    case '.kicad_sym':
      return 'sym'
    case '.kicad_mod':
      return 'mod'
    default:
      return null
  }
}

/**
 * 归一化 API 路径：保证以 `/` 开头、无 `.`/`..`/空段、无末尾斜杠。
 * 出现 `..` 或非法字符时返回 null（调用方按 400 处理）。
 */
export function normalize_api_path(input: string): string | null {
  const replaced = input.replace(/\\/g, '/')
  const segments: string[] = []
  for (const raw of replaced.split('/')) {
    if (raw === '' || raw === '.') continue
    if (raw === '..') return null
    // 冒号可能被用来拼 Windows 盘符或数据流（file.txt:stream）
    if (raw.includes(':') || raw.includes('\0')) return null
    segments.push(raw)
  }
  return `/${segments.join('/')}`
}

export interface Located {
  /** 本机绝对路径 */
  abs: string
  mount: Mount
  /** 相对挂载点的路径，已归一化，形如 `/a/b.kicad_sch` */
  rel: string
}

/** 把 API 路径映射到本机绝对路径；越界或未匹配任何挂载点返回 null */
export function locate(mounts: Mount[], api_path: string): Located | null {
  const normalized = normalize_api_path(api_path)
  if (normalized === null) return null

  const sorted = [...mounts].sort((a, b) => b.prefix.length - a.prefix.length)
  for (const mount of sorted) {
    const prefix = mount.prefix === '/' ? '' : mount.prefix
    if (normalized !== prefix && !normalized.startsWith(`${prefix}/`)) continue

    const rel = normalized.slice(prefix.length) || '/'
    const root_dir = path.resolve(mount.dir)
    const abs = path.resolve(root_dir, `.${rel}`)
    if (abs !== root_dir && !abs.startsWith(root_dir + path.sep)) return null
    return { abs, mount, rel }
  }
  return null
}