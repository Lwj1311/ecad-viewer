/**
 * 原理图层次树 —— 从 KiCad 项目的 schematic sheets + sheet_instances 构建
 *
 * 层次关系来自 KiCad 的 sheet_path（形如 `/rootUuid/sheetUuid/...`）。
 * 同一个 .kicad_sch 被多处引用时也能区分成不同节点。
 *
 * 核心逻辑参考原 ecad-viewer-app 的 build_schematic_hierarchy()：
 *   packages/ecad-viewer-app/src/kicanvas/schematic_hierarchy.ts
 */

import type { schematicProto } from '@huaqiu/kicad-sexpr-parser'
import type { LoadedKicadProject } from './kicad-project.ts'

/** 树节点 */
export interface HierarchyNode {
  sheet_path: string
  name: string
  /** 该页对应的 .kicad_sch 文件名（从 Sheetfile property 提取） */
  filename?: string
  page_number?: string
  /** 该页对应的已解析 proto，undefined 表示缺失 */
  document?: schematicProto.I_KicadSch
  /** true 表示层次里引用了该 sheet，但对应文件不在加载列表里 */
  missing: boolean
  children: HierarchyNode[]
}

/**
 * 构建层次树
 *
 * @param project  已加载好的 KiCad 项目
 * @returns        树的根节点数组（正常情况只有一个根）
 */
export function buildHierarchy(project: LoadedKicadProject): HierarchyNode[] {
  const rootUrl = project.rootSchUrl
  if (!rootUrl) return []

  const rootSch = project.schematics.get(rootUrl)
  if (!rootSch) return []

  // === 辅助数据结构 ===

  // projectDir：从根原理图 URL 推（相对路径 sheetfile 是相对于根图所在目录的）
  const rootDir = rootUrl.slice(0, rootUrl.lastIndexOf('/'))

  // 1. sheetfile → 对应的 .kicad_sch proto
  //    双 key 索引：basename + 相对路径，优先完整相对路径匹配
  const protoByFilename = new Map<string, schematicProto.I_KicadSch>()
  for (const [url, proto] of project.schematics) {
    const name = url.split('/').pop() ?? ''
    // key 1: 纯 basename（兜底，可能多子目录同名文件会错配）
    protoByFilename.set(name, proto)
    protoByFilename.set(name.toLowerCase(), proto)
    // key 2: 从根图目录起的相对路径（优先匹配，避免同名冲突）
    if (rootDir && url.startsWith(`${rootDir}/`)) {
      const rel = url.slice(rootDir.length + 1)
      protoByFilename.set(rel, proto)
      protoByFilename.set(rel.toLowerCase(), proto)
    }
  }

  // 2. path → page_number 映射
  //    来源1：顶层 sheet_instances（通常只有 root page "/" → "1"）
  //    来源2：每个 sheet 块内部的 instances
  //      ⚠️ sheet.instances.projects[].paths[].path 只到父层级，
  //      需要拼上当前 sheet.uuid 才是完整路径
  const pageByPath = new Map<string, string>()
  for (const inst of rootSch.sheet_instances ?? []) {
    if (inst.path && inst.page) pageByPath.set(inst.path, inst.page)
  }
  for (const sheet of rootSch.sheets ?? []) {
    for (const proj of sheet.instances?.projects ?? []) {
      for (const inst of proj.paths ?? []) {
        if (inst.path && inst.page) {
          const fullPath = `${inst.path}/${sheet.uuid}`
          pageByPath.set(fullPath, inst.page)
        }
      }
    }
  }

  // 3. root 自身的 uuid → root 的 sheet_path
  //    KiCad 约定：root page 的 path 是 `/{rootUuid}`
  const rootPath = `/${rootSch.uuid}`

  // === 工具函数 ===

  const getSheetfile = (sheet: schematicProto.I_SchematicSheet): string | undefined => {
    for (const p of sheet.properties ?? []) {
      const name = p.name.toLowerCase()
      if (name === 'sheetfile' || name === 'sheet file') return p.text || undefined
    }
    return undefined
  }

  const findProtoBySheetfile = (sheetfile?: string): schematicProto.I_KicadSch | undefined => {
    if (!sheetfile) return undefined
    const normalized = sheetfile.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '')
    // 优先：完整相对路径（如 "sch/Connectors.kicad_sch"）
    if (protoByFilename.has(normalized)) return protoByFilename.get(normalized)
    if (protoByFilename.has(normalized.toLowerCase())) return protoByFilename.get(normalized.toLowerCase())
    // fallback：纯 basename
    const baseName = normalized.split('/').pop() ?? normalized
    if (protoByFilename.has(baseName)) return protoByFilename.get(baseName)
    if (protoByFilename.has(baseName.toLowerCase())) return protoByFilename.get(baseName.toLowerCase())
    return undefined
  }

  const getSheetName = (
    sheet: schematicProto.I_SchematicSheet,
    sheetfile?: string,
  ): string => {
    for (const p of sheet.properties ?? []) {
      if (p.name.toLowerCase() === 'sheetname' && p.text) return p.text
    }
    return sheetfile ?? sheet.uuid.slice(0, 8)
  }

  // === 递归构建 ===

  const nodeFor = (
    sheetPath: string,
    name: string,
    filename: string | undefined,
    document: schematicProto.I_KicadSch | undefined,
    missing: boolean,
  ): HierarchyNode => ({
    sheet_path: sheetPath,
    name,
    filename,
    page_number: pageByPath.get(sheetPath),
    document,
    missing,
    children: [],
  })

  const walk = (node: HierarchyNode) => {
    const doc = node.document
    if (!doc) return

    for (const sheet of doc.sheets ?? []) {
      const childPath = `${node.sheet_path}/${sheet.uuid}`
      const sheetfile = getSheetfile(sheet)
      const childProto = findProtoBySheetfile(sheetfile)
      const sheetName = getSheetName(sheet, sheetfile)

      if (!childProto) {
        node.children.push(nodeFor(childPath, sheetName, sheetfile, undefined, true))
      } else {
        const child = nodeFor(childPath, sheetName, sheetfile, childProto, false)
        node.children.push(child)
        walk(child)
      }
    }
  }

  const root = nodeFor(rootPath, 'Root', rootUrl.split('/').pop(), rootSch, false)
  // Root 的 page_number：顶层 sheet_instances 用 path="/"，但 rootPath 是 `/${rootUuid}`
  if (!root.page_number) root.page_number = pageByPath.get('/')
  walk(root)

  sortByPage(root.children)
  return [root]
}

/** 按页码数字排序，没有页码的放最后 */
function sortByPage(nodes: HierarchyNode[]) {
  const withPage = nodes
    .filter((n) => n.page_number)
    .sort((a, b) => compareNumeric(a.page_number!, b.page_number!))
  const withoutPage = nodes.filter((n) => !n.page_number)

  nodes.length = 0
  nodes.push(...withPage, ...withoutPage)

  for (const node of nodes) sortByPage(node.children)
}

/** 数字字符串比较："2" < "10" */
function compareNumeric(a: string, b: string): number {
  const na = Number(a)
  const nb = Number(b)
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return a.localeCompare(b)
}
