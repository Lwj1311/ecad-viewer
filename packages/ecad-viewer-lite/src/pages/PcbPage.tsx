import { useCallback, useState } from 'react'

import { KicadCanvas } from '@/components/KicadCanvas.tsx'
import { HomeButton } from '@/components/HomeButton.tsx'
import { PanelResizeHandle, usePanelWidth } from '@/components/PanelResizeHandle.tsx'
import { PanelToggleBall } from '@/components/PanelToggleBall.tsx'
import { PropertiesPanel, describePcbItem } from '@/components/PropertiesPanel.tsx'
import { PcbLeftPanel, type BoardViewerLike } from '@/components/PcbLeftPanel.tsx'
import type { LoadedKicadProject } from '@/utils/kicad-project.ts'

interface PcbPageProps {
  project: LoadedKicadProject
  /** 返回工程选择器 */
  on_home: () => void
}

/** 重叠命中的候选列表（对应原项目 selection-pop-menu） */
interface MultiSelection {
  items: unknown[]
  pos: { x: number; y: number }
}

export function PcbPage({ project, on_home }: PcbPageProps) {
  const [selectedItem, setSelectedItem] = useState<unknown>(null)
  const [viewer, setViewer] = useState<BoardViewerLike | null>(null)
  const [multi, setMulti] = useState<MultiSelection | null>(null)
  const [leftOpen, setLeftOpen] = useState(true)
  const [rightOpen, setRightOpen] = useState(true)

  // 两侧面板宽度：可拖拽、可记忆（localStorage）
  const leftPanel = usePanelWidth({
    storage_key: 'ecad-lite:pcb-left-width',
    default_width: 240,
    min: 180,
    max: 520,
  })
  const rightPanel = usePanelWidth({
    storage_key: 'ecad-lite:pcb-right-width',
    default_width: 320,
    min: 200,
    max: 640,
  })

  const entryPcb = project.entryPcb ?? [...project.pcbs.values()][0]

  const handleSelect = useCallback((item: unknown) => {
    setSelectedItem(item)
    setMulti(null)
    // 选中对象时自动展开右侧属性栏（取消选中不收起，避免面板来回跳）
    if (item) setRightOpen(true)
  }, [])

  const handleReady = useCallback((instance: unknown | null) => {
    setViewer(instance as BoardViewerLike | null)
  }, [])

  const handleMultiSelect = useCallback((items: unknown[], pos: { x: number; y: number }) => {
    setMulti({ items, pos })
  }, [])

  const chooseCandidate = useCallback((item: unknown) => {
    setSelectedItem(item)
    setMulti(null)
    // 从重叠候选里选中对象时同样展开属性栏
    if (item) setRightOpen(true)
  }, [])

  if (!entryPcb) {
    return (
      <div style={{ padding: 40, color: '#c00' }}>
        Failed to load PCB. Found {project.pcbs.size} .kicad_pcb file(s), but the entry file could not be parsed.
      </div>
    )
  }

  return (
    <div style={layoutStyle}>
      {/* 左侧整块（Layers 面板 + 折叠条 + 拖拽条）共用一个渐变底色 */}
      <div className="side-panel-group side-panel-group--left">
        {/* Layers / Objects / Nets 面板：始终挂载，只切换显隐，
            以保持它注册在 viewer 上的 layer_visibility_ctrl 不丢失 */}
        <aside
          className="side-panel side-panel--left"
          style={{
            ...leftSideStyle,
            width: leftPanel.width,
            minWidth: leftPanel.min,
            display: leftOpen ? 'flex' : 'none',
          }}
        >
          <PcbLeftPanel viewer={viewer} nets={entryPcb.nets ?? []} />
        </aside>

        {leftOpen && <PanelResizeHandle side="left" panel={leftPanel} />}
      </div>

      <div style={canvasWrapStyle}>
        <KicadCanvas
          kind="pcb"
          data={entryPcb}
          onSelect={handleSelect}
          onReady={handleReady}
          onMultiSelect={handleMultiSelect}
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
              ...rightSideStyle,
              width: rightPanel.width,
              minWidth: rightPanel.min,
            }}
          >
            <PropertiesPanel selectedItem={selectedItem} viewer={viewer} />
          </aside>
        )}
      </div>

      <PanelToggleBall
        side="left"
        open={leftOpen}
        onToggle={() => setLeftOpen((v) => !v)}
        label={leftOpen ? 'Hide layers panel' : 'Show layers panel'}
      />
      <PanelToggleBall
        side="right"
        open={rightOpen}
        onToggle={() => setRightOpen((v) => !v)}
        label={rightOpen ? 'Hide properties' : 'Show properties'}
      />

      {/* 重叠命中候选弹窗：对应原项目的 selection-pop-menu */}
      {multi && (
        <>
          <div style={popupBackdropStyle} onClick={() => setMulti(null)} />
          <div
            style={{
              ...popupStyle,
              left: Math.min(multi.pos.x, window.innerWidth - 260),
              top: Math.min(multi.pos.y, window.innerHeight - 40),
            }}
          >
            {multi.items.map((entry, idx) => {
              const candidate = (entry as { item?: unknown }).item
              if (!candidate) return null
              return (
                <div
                  key={idx}
                  className="pcb-panel-row"
                  data-visible="true"
                  onClick={() => chooseCandidate(candidate)}
                >
                  <span className="pcb-panel-name">{describePcbItem(candidate, viewer)}</span>
                </div>
              )
            })}
          </div>
        </>
      )}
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

const leftSideStyle: React.CSSProperties = {
  flexDirection: 'column',
  overflow: 'hidden',
  flexShrink: 0,
}

const rightSideStyle: React.CSSProperties = {
  overflowY: 'auto',
  flexShrink: 0,
}

const canvasWrapStyle: React.CSSProperties = {
  flex: 1,
  position: 'relative',
  overflow: 'hidden',
  background: '#000',
}

const popupBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 20,
  background: 'transparent',
}

const popupStyle: React.CSSProperties = {
  position: 'fixed',
  zIndex: 21,
  minWidth: 200,
  maxWidth: 320,
  maxHeight: 260,
  overflowY: 'auto',
  padding: '2px 0',
  background: 'var(--panel-popover-bg)',
  border: '1px solid var(--panel-edge)',
  borderRadius: 4,
  boxShadow: '0 6px 20px rgba(0, 0, 0, 0.55)',
}
