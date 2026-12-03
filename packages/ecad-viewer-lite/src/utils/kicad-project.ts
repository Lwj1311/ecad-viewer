/**
 * KiCad Project 构建 —— 散文件（pro / sch / pcb）→ 渲染可用数据结构
 *
 * 链路：
 *   URL 入口文件
 *     → 推导出目录
 *     → 尝试 /__list API 枚举（有则全量加载）
 *     → 降级：只加载入口 + 猜测的 pro/pcb
 *     → **递归**：遍历已加载 proto 的 sheets，找出所有 sheetfile → 加载子文件
 *     → 返回 LoadedKicadProject
 *
 * 关键设计：即使没有 /__list API，也能通过 sheetfile 引用发现所有关联文件。
 */

import { BoardParser, SchematicParser } from '@huaqiu/kicad-sexpr-parser'
import type { boardProto, schematicProto } from '@huaqiu/kicad-sexpr-parser'

import { dirOf, guessProUrlFromEntry, listKicadFiles, loadFileText, projectBaseName } from './file-loader.ts'

/** 一个已解析好的 KiCad 项目 */
export interface LoadedKicadProject {
  /** 入口文件 URL */
  entryUrl: string
  /** 是否找到了 .kicad_pro */
  hasPro: boolean
  /** .kicad_pro URL（如果有） */
  proUrl?: string
  /** 所有 .kicad_sch 及其解析结果 */
  schematics: Map<string, schematicProto.I_KicadSch>
  /** 所有 .kicad_pcb 及其解析结果 */
  pcbs: Map<string, boardProto.I_KicadPCB>
  /** 推导出的 root schematic URL */
  rootSchUrl?: string
  /** 入口文件的类型 */
  entryKind: 'schematic' | 'pcb'
  /** 入口文件对应的已解析对象 */
  entrySchematic?: schematicProto.I_KicadSch
  entryPcb?: boardProto.I_KicadPCB
}

/** 从 sheet properties 里提取 Sheetfile 字段 */
function extractSheetfile(sheet: schematicProto.I_SchematicSheet): string | undefined {
  for (const p of sheet.properties ?? []) {
    const name = p.name.toLowerCase()
    if (name === 'sheetfile' || name === 'sheet file') return p.text || undefined
  }
  return undefined
}

/**
 * 从 sheetfile 推导 URL
 *
 * sheetfile 可能是：
 *   - 纯文件名（"ampli_ht.kicad_sch"）→ 同级目录
 *   - 带相对路径（"sch/Connectors.kicad_sch"）→ 保留子目录层级
 *   - Windows 风格（"sub\\foo.kicad_sch"）→ 统一成 /
 */
function sheetfileToUrl(projectDir: string, sheetfile: string): string {
  const normalized = sheetfile.replace(/\\/g, '/')
  // 去掉开头的 ./ 或 /
  const cleaned = normalized.replace(/^\.\//, '').replace(/^\//, '')
  return `${projectDir}/${cleaned}`
}

/**
 * 从已加载的 proto 递归发现并加载 sheetfile 引用的子文件
 * 返回新发现并加载的文件数
 */
async function discoverAndLoadSheets(
  schematics: Map<string, schematicProto.I_KicadSch>,
  projectDir: string,
): Promise<number> {
  const allNewUrls = new Set<string>()

  // BFS：每轮遍历当前所有 schematics，找 sheetfile，收集新 URL
  let changed = true
  while (changed) {
    changed = false
    const protoList = [...schematics.values()]

    for (const proto of protoList) {
      for (const sheet of proto.sheets ?? []) {
        const sheetfile = extractSheetfile(sheet)
        if (!sheetfile) continue
        const newUrl = sheetfileToUrl(projectDir, sheetfile)
        if (!schematics.has(newUrl) && !allNewUrls.has(newUrl)) {
          allNewUrls.add(newUrl)
          changed = true
        }
      }
    }
  }

  if (allNewUrls.size === 0) return 0

  // 并行加载所有新发现的文件
  await Promise.all(
    [...allNewUrls].map(async (url) => {
      try {
        const text = await loadFileText(url)
        schematics.set(url, new SchematicParser().parse(text))
      } catch (e) {
        console.warn(`[kicad-project] skip referenced sheet ${url}:`, (e as Error).message)
      }
    }),
  )

  return allNewUrls.size
}

/**
 * 主入口：从任意 kicad 文件 URL 出发，构建完整项目
 */
export async function buildKicadProject(entryUrl: string): Promise<LoadedKicadProject> {
  const entryKind: 'schematic' | 'pcb' = /\.kicad_pcb$/i.test(entryUrl) ? 'pcb' : 'schematic'
  const projectDir = dirOf(entryUrl)
  const entryBase = projectBaseName(entryUrl)

  // === 1. 尝试枚举目录 ===
  let allFiles: string[] = []
  try {
    allFiles = await listKicadFiles(projectDir)
  } catch {
    allFiles = []
  }
  const hasListApi = allFiles.length > 0

  // === 2. 判断入口是否是一个"项目根文件" ===
  //    只有同名 .kicad_pro 才算项目根；否则就是"单独打开一个子原理图"，
  //    直接按入口文件加载（只拉入口 + sheetfile 递归发现）。
  let proUrl: string | undefined
  let hasPro = false

  if (hasListApi) {
    // 只匹配 basename 相同的 .kicad_pro
    const pros = allFiles.filter((f) => /\.kicad_pro$/i.test(f))
    const matchedPro = pros.find((f) => projectBaseName(f) === entryBase)
    if (matchedPro) {
      proUrl = matchedPro
      hasPro = true
    }
  } else {
    const guessedPro = guessProUrlFromEntry(entryUrl)
    if (guessedPro) {
      try {
        const text = await loadFileText(guessedPro)
        if (text) {
          proUrl = guessedPro
          hasPro = true
        }
      } catch {
        /* 没有同名 .kicad_pro → 单独文件模式 */
      }
    }
  }

  // === 3. 确定初始加载集合 ===
  let schUrls: string[] = []
  let pcbUrls: string[] = []
  let rootSchUrl: string | undefined

  if (hasPro && proUrl && hasListApi) {
    // 项目根模式 + 有枚举 API：加载目录所有关联文件
    schUrls = allFiles.filter((f) => /\.kicad_sch$/i.test(f))
    pcbUrls = allFiles.filter((f) => /\.kicad_pcb$/i.test(f))
    rootSchUrl = proUrl.replace(/\.kicad_pro$/i, '.kicad_sch')
  } else if (hasPro && proUrl && !hasListApi) {
    // 项目根模式 + 无枚举：入口文件 + 猜测的根 sch/pcb
    const dir = projectDir
    if (entryKind === 'schematic') schUrls = [entryUrl]
    else pcbUrls = [entryUrl]
    const guessedRootSch = `${dir}/${entryBase}.kicad_sch`
    if (!schUrls.includes(guessedRootSch)) schUrls.push(guessedRootSch)
    const guessedPcb = `${dir}/${entryBase}.kicad_pcb`
    if (!pcbUrls.includes(guessedPcb)) pcbUrls.push(guessedPcb)
    rootSchUrl = guessedRootSch
  } else {
    // 单独文件模式：只加载入口文件，后续靠 discoverAndLoadSheets 递归
    if (entryKind === 'schematic') {
      schUrls = [entryUrl]
      rootSchUrl = entryUrl
    } else {
      pcbUrls = [entryUrl]
      rootSchUrl = undefined
    }
  }

  // === 4. 初始加载 ===
  const schematics = new Map<string, schematicProto.I_KicadSch>()
  const pcbs = new Map<string, boardProto.I_KicadPCB>()
  /** 入口文件本身的加载失败要抛出去，别被“0 个文件”的兜底文案吃掉 */
  let entry_error: Error | null = null

  await Promise.all([
    ...schUrls.map(async (url) => {
      try {
        const text = await loadFileText(url)
        schematics.set(url, new SchematicParser().parse(text))
      } catch (e) {
        if (url === entryUrl) entry_error = e as Error
        console.warn(`[kicad-project] skip schematic ${url}:`, (e as Error).message)
      }
    }),
    ...pcbUrls.map(async (url) => {
      try {
        const text = await loadFileText(url)
        pcbs.set(url, new BoardParser().parse(text))
      } catch (e) {
        if (url === entryUrl) entry_error = e as Error
        console.warn(`[kicad-project] skip PCB ${url}:`, (e as Error).message)
      }
    }),
  ])

  const entry_loaded = entryKind === 'schematic' ? schematics.has(entryUrl) : pcbs.has(entryUrl)
  if (!entry_loaded) {
    throw entry_error ?? new Error(`入口文件未能解析: ${entryUrl}`)
  }

  // === 5. 递归发现并加载 sheetfile 引用的子文件（关键！） ===
  const discovered = await discoverAndLoadSheets(schematics, projectDir)
  if (discovered > 0) {
    console.log(`[kicad-project] discovered ${discovered} additional .kicad_sch files via sheet references`)
  }

  // === 6. 组装结果 ===
  const result: LoadedKicadProject = {
    entryUrl,
    hasPro,
    proUrl,
    schematics,
    pcbs,
    rootSchUrl,
    entryKind,
    entrySchematic: entryKind === 'schematic' ? schematics.get(entryUrl) : undefined,
    entryPcb: entryKind === 'pcb' ? pcbs.get(entryUrl) : undefined,
  }

  return result
}
