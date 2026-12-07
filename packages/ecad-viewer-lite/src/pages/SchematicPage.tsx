import { useCallback, useMemo, useState } from 'react'

import { HierarchyTree } from '@/components/HierarchyTree.tsx'
import { HomeButton } from '@/components/HomeButton.tsx'
import { KicadCanvas } from '@/components/KicadCanvas.tsx'
import { PanelResizeHandle, usePanelWidth } from '@/components/PanelResizeHandle.tsx'
import { PanelToggleBall } from '@/components/PanelToggleBall.tsx'
import { PropertiesPanel } from '@/components/PropertiesPanel.tsx'
import { buildHierarchy, type HierarchyNode } from '@/utils/hierarchy.ts'
import type { LoadedKicadProject } from '@/utils/kicad-project.ts'
import type { schematicProto } from '@huaqiu/kicad-sexpr-parser'

interface SchematicPageProps {
  project: LoadedKicadProject
  /** 返回工程选择器 */
  on_home: () => void
}

export function SchematicPage({ project, on_home }: SchematicPageProps) {
  const hierarchy = useMemo(() => buildHierarchy(project), [project])

  const rootNode = hierarchy[0]
  const initialDoc =
    rootNode?.document ??
    project.entrySchematic ??
    (project.rootSchUrl ? project.schematics.get(project.rootSchUrl) : undefined) ??
    [...project.schematics.values()][0]

  const [currentDoc, setCurrentDoc] = useState<schematicProto.I_KicadSch | undefined>(initialDoc)
  const [activeSheetPath, setActiveSheetPath] = useState<string | undefined>(
    rootNode?.sheet_path,
  )
  const [selectedItem, setSelectedItem] = useState<unknown>(null)

  // 左右侧边栏折叠状态
  const [leftOpen, setLeftOpen] = useState(true)
  const [rightOpen, setRightOpen] = useState(true)

  // 两侧面板宽度：可拖拽、可记忆（localStorage）
  const leftPanel = usePanelWidth({
    storage_key: 'ecad-lite:sch-left-width',
    default_width: 220,
    min: 160,
    max: 480,
  })
  const rightPanel = usePanelWidth({
    storage_key: 'ecad-lite:sch-right-width',
    default_width: 300,
    min: 200,
    max: 560,
  })

  const handleSelectNode = useCallback((node: HierarchyNode) => {
    if (node.missing || !node.document) return
    setCurrentDoc(node.document)
    setActiveSheetPath(node.sheet_path)
    setSelectedItem(null)
  }, [])

  const handleCanvasSelect = useCallback((item: unknown) => {
    setSelectedItem(item)
    // 选中对象时自动展开右侧属性栏（取消选中不收起，避免面板来回跳）
    if (item) setRightOpen(true)
  }, [])

  const handleSheetChange = useCallback(
    (sheetfile: string, sheetPath: string) => {
      const baseName = sheetfile.split(/[\\/]/).pop() ?? sheetfile

      let targetDoc: schematicProto.I_KicadSch | undefined
      for (const [url, proto] of project.schematics) {
        const urlName = url.split('/').pop() ?? ''
        if (urlName === baseName || urlName.toLowerCase() === baseName.toLowerCase()) {
          targetDoc = proto
          break
        }
      }

      if (targetDoc) {
        setCurrentDoc(targetDoc)
        setActiveSheetPath(sheetPath)
        setSelectedItem(null)
      } else {
        console.warn('[SchematicPage] sheetfile not found:', sheetfile)
      }
    },
    [project],
  )

  if (!currentDoc) {
    return (
      <div style={{ padding: 40, color: '#c00' }}>
        Failed to load schematic. Found {project.schematics.size} .kicad_sch file(s), but the entry file could not be parsed.
      </div>
    )
  }

  return (
    <div style={layoutStyle}>
      {/* 左侧整块（层次树 + 折叠条 + 拖拽条）共用一个渐变底色 */}
      <div className="side-panel-group side-panel-group--left">
        {leftOpen && (
          <aside
            className="side-panel side-panel--left"
            style={{
              ...sideStyle,
              width: leftPanel.width,
              minWidth: leftPanel.min,
            }}
          >
            <div style={{ flex: 1, overflowY: 'auto' }}>
              <HierarchyTree
                nodes={hierarchy}
                activePath={activeSheetPath}
                onSelect={handleSelectNode}
              />
            </div>
          </aside>
        )}

        {leftOpen && <PanelResizeHandle side="left" panel={leftPanel} />}
      </div>

      {/* 中间：Canvas */}
      <div style={canvasWrapStyle}>
        <KicadCanvas
          key={activeSheetPath}
          kind="schematic"
          data={currentDoc}
          sheet_path={activeSheetPath}
          onSelect={handleCanvasSelect}
          onSheetChange={handleSheetChange}
        />
        {/* 浮在画布左上角：不受左右面板折叠影响，永远可见 */}
        <HomeButton on_home={on_home} />
      </div>

      {/* 右侧整块（拖拽条 + 折叠条 + 属性面板）共用一个渐变底色 */}
      <div className="side-panel-group side-panel-group--right">
        {rightOpen && <PanelResizeHandle side="right" panel={rightPanel} />}

        {rightOpen && (
          <aside
            className="side-panel side-panel--right"
            style={{
              ...sideStyle,
              width: rightPanel.width,
              minWidth: rightPanel.min,
            }}
          >
            <PropertiesPanel selectedItem={selectedItem} sheet_path={activeSheetPath} />
          </aside>
        )}
      </div>

      <PanelToggleBall
        side="left"
        open={leftOpen}
        onToggle={() => setLeftOpen((v) => !v)}
        label={leftOpen ? 'Hide hierarchy' : 'Show hierarchy'}
      />
      <PanelToggleBall
        side="right"
        open={rightOpen}
        onToggle={() => setRightOpen((v) => !v)}
        label={rightOpen ? 'Hide properties' : 'Show properties'}
      />
    </div>
  )
}

const layoutStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'row',
  height: '100vh',
  background: 'var(--app-bg)',
  color: 'var(--panel-text)',
  fontFamily: 'var(--panel-font-family)',
  fontSize: 'var(--panel-font-size)',
  overflow: 'hidden',
}

const sideStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  flexShrink: 0,
}

const canvasWrapStyle: React.CSSProperties = {
  flex: 1,
  position: 'relative',
  overflow: 'hidden',
  background: '#000',
}
