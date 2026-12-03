/**
 * 原理图层次树 —— 对齐原 ecad-viewer-app 的 SchHierarchyTreeElement 设计
 *
 * 关键设计（与原项目一致）：
 *   - expanded 状态用 Set<string> 维护 sheet_path，根节点初始化时全部展开
 *   - caret（▾/▸）单独可点击 → 切换展开/折叠
 *   - row 可点击 → 通知父组件切换页面
 *   - 页码在最右侧显示
 *   - activePath 改变时自动展开所有祖先节点
 */

import { useEffect, useState, useCallback } from 'react'

import type { HierarchyNode } from '@/utils/hierarchy.ts'

interface HierarchyTreeProps {
  nodes: HierarchyNode[]
  activePath?: string
  onSelect: (node: HierarchyNode) => void
}

const INDENT = 14

/** 初始化展开集合：全部节点都展开（与 KiCad 默认一致） */
function collectAllPaths(nodes: HierarchyNode[]): string[] {
  const paths: string[] = []
  const walk = (ns: HierarchyNode[]) => {
    for (const n of ns) {
      if (n.children.length > 0) paths.push(n.sheet_path)
      walk(n.children)
    }
  }
  walk(nodes)
  return paths
}

/** 展开 activePath 的所有祖先，保证高亮行可见 */
function ancestorPaths(sheetPath: string): string[] {
  const parents: string[] = []
  let p = sheetPath
  for (;;) {
    const idx = p.lastIndexOf('/')
    if (idx <= 0) break
    p = p.slice(0, idx)
    parents.push(p)
  }
  return parents
}

export function HierarchyTree({ nodes, activePath, onSelect }: HierarchyTreeProps) {
  // expanded: Set of sheet_path that are currently expanded
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(collectAllPaths(nodes)))

  // 当 activePath 改变时，自动展开所有祖先
  useEffect(() => {
    if (!activePath) return
    setExpanded((prev) => {
      const next = new Set(prev)
      for (const p of ancestorPaths(activePath)) next.add(p)
      return next
    })
  }, [activePath])

  const toggleExpanded = useCallback((sheetPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(sheetPath)) next.delete(sheetPath)
      else next.add(sheetPath)
      return next
    })
  }, [])

  if (nodes.length === 0) {
    return <div style={emptyStyle}>(no hierarchy)</div>
  }

  return (
    <div style={{ padding: '8px 6px 12px 4px' }}>
      {nodes.map((n) => (
        <TreeNode
          key={n.sheet_path}
          node={n}
          depth={0}
          expanded={expanded}
          activePath={activePath}
          onToggleExpand={toggleExpanded}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}

interface TreeNodeProps {
  node: HierarchyNode
  depth: number
  expanded: Set<string>
  activePath?: string
  onToggleExpand: (sheetPath: string) => void
  onSelect: (node: HierarchyNode) => void
}

// 树节点用亮青色系：在石墨蓝背景上跳得出来，层级越深亮度稍降
function nodeColor(depth: number, missing: boolean, active: boolean): string {
  if (missing) return '#a98b90'
  if (active) return '#eaf6ff'
  if (depth === 0) return '#9ceaf7'
  if (depth === 1) return '#7fd8ec'
  return '#63c3dd'
}

function TreeNode({ node, depth, expanded, activePath, onToggleExpand, onSelect }: TreeNodeProps) {
  const hasChildren = node.children.length > 0
  const isExpanded = expanded.has(node.sheet_path)
  const isActive = node.sheet_path === activePath
  const clickable = !node.missing && node.document !== undefined

  const caretLabel = hasChildren ? (isExpanded ? '▾' : '▸') : ''

  return (
    <div>
      <div
        className="tree-row"
        data-active={isActive}
        style={{
          ...rowStyle,
          paddingLeft: depth * INDENT,
          background: isActive ? 'rgba(91, 155, 213, 0.16)' : 'transparent',
          color: nodeColor(depth, node.missing, isActive),
          fontStyle: node.missing ? 'italic' : 'normal',
          cursor: clickable ? 'pointer' : 'default',
        }}
        onClick={(e) => {
          if (!clickable) return
          // 区分 caret 点击（切换展开）和 row 点击（切换页面）
          const target = e.target as HTMLElement
          if (target.dataset.role === 'caret') {
            if (hasChildren) onToggleExpand(node.sheet_path)
            return
          }
          onSelect(node)
        }}
        title={
          node.missing
            ? `Missing file: ${node.filename ?? 'unknown'}`
            : node.filename ?? node.sheet_path
        }
      >
        {/* 层级引导线：每一层祖先画一条极淡竖线，深一点的层级才看得出从属关系 */}
        {depth > 0 && (
          <div style={guideLayerStyle} aria-hidden>
            {Array.from({ length: depth }, (_, i) => (
              <span
                key={i}
                style={{
                  position: 'absolute',
                  top: -1,
                  bottom: -1,
                  left: 2 + i * INDENT + INDENT / 2,
                  width: 1,
                  background: 'rgba(255, 255, 255, 0.09)',
                }}
              />
            ))}
          </div>
        )}
        <span
          data-role="caret"
          style={caretStyle}
          onClick={(e) => {
            e.stopPropagation()
            if (hasChildren) onToggleExpand(node.sheet_path)
          }}
        >
          {caretLabel}
        </span>
        <span style={labelStyle}>{node.name}</span>
        {node.page_number !== undefined && node.page_number !== null && (
          <span style={pageStyle}>P{node.page_number}</span>
        )}
      </div>
      {hasChildren && isExpanded && (
        <div>
          {node.children.map((c) => (
            <TreeNode
              key={c.sheet_path}
              node={c}
              depth={depth + 1}
              expanded={expanded}
              activePath={activePath}
              onToggleExpand={onToggleExpand}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  )
}

const emptyStyle: React.CSSProperties = {
  padding: 12,
  color: 'var(--panel-text-faint)',
  fontFamily: 'var(--panel-font-family)',
  fontSize: 'var(--panel-font-size)',
}

const rowStyle: React.CSSProperties = {
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  margin: '1px 4px',
  padding: '3px 6px 3px 2px',
  borderRadius: 4,
  fontFamily: 'var(--panel-font-family)',
  /* 树节点比属性栏正文大一档，扫视层次时更清楚 */
  fontSize: 'calc(var(--panel-font-size) + 1px)',
  userSelect: 'none',
  whiteSpace: 'nowrap',
  transition: 'background 0.15s',
}

const guideLayerStyle: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  pointerEvents: 'none',
}

const caretStyle: React.CSSProperties = {
  flex: `0 0 ${INDENT}px`,
  width: INDENT,
  textAlign: 'center',
  opacity: 0.7,
  cursor: 'pointer',
  userSelect: 'none',
  fontSize: 13,
}

const labelStyle: React.CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  flex: 1,
  minWidth: 0,
}

const pageStyle: React.CSSProperties = {
  marginLeft: 'auto',
  paddingLeft: 8,
  fontSize: 12,
  color: 'var(--panel-text-faint)',
  /* 页码用等宽数字，右对齐才整齐 */
  fontVariantNumeric: 'tabular-nums',
}
