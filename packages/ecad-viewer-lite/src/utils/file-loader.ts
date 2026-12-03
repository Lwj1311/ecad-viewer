/**
 * 文件加载器 —— 开发阶段和 dsh 集成阶段共用
 *
 * 两种模式：
 *   - DEV 模式：Vite 自带中间件 serve /demos/* 和 /__list?dir=xxx
 *   - DSH 模式：dsh 起 HTTP server，前端通过 fetch 访问
 *
 * 本文件只关心"从 URL 路径加载文件内容"和"枚举目录"两个操作。
 * 调用方（kicad-project.ts）负责传入正确的 URL 路径。
 */

/**
 * 加载单个文件的文本内容
 * 路径就是 URL 路径，如 /demos/sonde xilinx/sonde xilinx.kicad_sch
 */
export async function loadFileText(urlPath: string): Promise<string> {
  const res = await fetch(encodeURI(urlPath).replace(/%2F/g, '/'))
  if (!res.ok) {
    throw new Error(`Failed to load ${urlPath}: HTTP ${res.status}`)
  }
  return res.text()
}

/**
 * 枚举目录下的 .kicad_* 文件
 * 通过 /__list?dir=xxx API
 */
export async function listKicadFiles(dirUrl: string): Promise<string[]> {
  const url = `/__list?dir=${encodeURIComponent(dirUrl)}`
  const res = await fetch(url)
  if (!res.ok) return []
  const data = (await res.json()) as { files: string[] }
  return data.files ?? []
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
  // 同级同主文件名
  return `${dir}/${base}.kicad_pro`
}
