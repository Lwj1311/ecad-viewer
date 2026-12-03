import { useEffect, useRef, useState, type MutableRefObject } from 'react'

import type { boardProto, schematicProto } from '@huaqiu/kicad-sexpr-parser'
import { renderPcb, renderSchematic } from '@huaqiu/ecad-renderer'

/** 支持的渲染目标类型 */
export type KicadCanvasKind = 'schematic' | 'pcb'

/** 选中事件回调 */
export type OnSelect = (item: unknown) => void

/** Sheet 双击进入子图事件回调 */
export type OnSheetChange = (sheetfile: string, sheetPath: string) => void

/** viewer 就绪 / 销毁时回调（销毁时传 null） */
export type OnReady = (viewer: unknown | null) => void

/** 重叠命中多个 item 时回调（对应原项目的 fitter-selection 候选弹窗） */
export type OnMultiSelect = (items: unknown[], position: { x: number; y: number }) => void

interface KicadCanvasProps {
  kind: KicadCanvasKind
  /** 已解析好的 proto 对象 */
  data: schematicProto.I_KicadSch | boardProto.I_KicadPCB
  /** 层次原理图当前页的 sheet_path（仅 schematic 有效） */
  sheet_path?: string
  onSelect?: OnSelect
  /** 双击原理图 Sheet 符号进入子图时触发 */
  onSheetChange?: OnSheetChange
  /** viewer 渲染完成 / 卸载时回调，供外部面板操作 viewer（如 PCB 层可见性） */
  onReady?: OnReady
  /** 点击处命中多个 item 时触发（PCB），坐标为视口坐标 */
  onMultiSelect?: OnMultiSelect
}

/**
 * 通用 KiCad Canvas 渲染组件
 * 内部通过 ecad-renderer.renderSchematic / renderPcb 完成渲染
 * viewer 实例内部持有，但不向外暴露类型（由 ecad-renderer 内部定义）
 */
export function KicadCanvas({
  kind,
  data,
  sheet_path,
  onSelect,
  onSheetChange,
  onReady,
  onMultiSelect,
}: KicadCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const viewerRef: MutableRefObject<unknown> = useRef(null)
  /** 最近一次指针位置（视口坐标），用于给候选弹窗定位 */
  const pointerRef = useRef({ x: 0, y: 0 })
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!canvasRef.current) return

    let cancelled = false
    let disposeFn: (() => void) | null = null
    let removeSelectListener: (() => void) | null = null
    let removeSheetChangeListener: (() => void) | null = null
    let removeFitterListener: (() => void) | null = null
    let removePointerListener: (() => void) | null = null
    let removeBlankClickListener: (() => void) | null = null
    /**
     * 渲染器只在命中 item 时才派发 kicanvas:select，空白处点击什么都不发。
     * 这里用“这次点击到底有没有收到 select”反推空白点击，从而把选中态清掉。
     */
    let hit_in_gesture = false

    const run = async () => {
      try {
        const result =
          kind === 'schematic'
            ? await renderSchematic(data as schematicProto.I_KicadSch, {
                canvas: canvasRef.current!,
                interactive: true,
              })
            : await renderPcb(data as boardProto.I_KicadPCB, {
                canvas: canvasRef.current!,
                interactive: true,
              })

        if (cancelled) {
          result.dispose()
          return
        }

        disposeFn = result.dispose
        viewerRef.current = result.viewer

        const viewer = result.viewer as EventTarget & {
          zoom_fit_top_item?: () => void
          show_drawing_sheet?: boolean
          paint?: () => void
          draw?: () => void
          document?: { uuid?: string }
          load?: (doc: unknown, sheet_path?: string) => Promise<void>
        }

        // 图纸边框 / 标题栏：渲染器默认关闭（独立渲染只负责文件本身），
        // lite 这里按 KiCad 文档视图的观感打开，并重绘一次让图框层生效。
        // 注意必须在 onReady 之前完成，避免外层面板拿到未重绘的 viewer。
        const needsDrawingSheet = viewer.show_drawing_sheet === false
        if (needsDrawingSheet) {
          viewer.show_drawing_sheet = true
        }

        // 层次原理图页码：renderSchematic 只按根页路径加载，这里拿渲染器
        // 已经建好的 document 再 load 一次，把当前 sheet_path 带进去
        // （符号的层次位号、painter 的 instance 解析都依赖它）。
        // SchematicViewer.load 在 document 未变且路径未变时是空操作，
        // 所以下面按“这次 load 到底会不会重绘”决定是否补一次 paint/draw。
        let repaintedByLoad = false
        if (kind === 'schematic' && viewer.document && viewer.load) {
          const defaultPath = viewer.document.uuid
            ? `/${viewer.document.uuid}`
            : undefined
          repaintedByLoad = !!sheet_path && sheet_path !== defaultPath
          await viewer.load(viewer.document, sheet_path)
        }

        if (needsDrawingSheet && !repaintedByLoad && viewer.paint && viewer.draw) {
          viewer.paint()
          viewer.draw()
        }

        onReady?.(result.viewer)

        // 监听选中事件（viewer 继承 EventTarget）
        const selectHandler = (e: Event) => {
          const detail = (e as CustomEvent<{ item: unknown; previous: unknown }>).detail
          if (detail?.item) hit_in_gesture = true
          onSelect?.(detail.item)
        }
        viewer.addEventListener('kicanvas:select', selectHandler as EventListener)
        removeSelectListener = () => {
          viewer.removeEventListener('kicanvas:select', selectHandler as EventListener)
        }

        // 监听 SheetChangeEvent —— 双击原理图 Sheet 符号时 viewer 自动派发
        // SheetChangeEvent.detail = sheetfile (string), sheet_path 挂在事件对象上
        if (kind === 'schematic') {
          const sheetChangeHandler = (e: Event) => {
            const ce = e as CustomEvent<string> & { sheet_path?: string }
            const sheetfile = ce.detail
            const sheetPath = ce.sheet_path
            if (sheetfile && sheetPath) {
              onSheetChange?.(sheetfile, sheetPath)
            }
          }
          viewer.addEventListener('kicanvas:sheet:change', sheetChangeHandler as EventListener)
          removeSheetChangeListener = () => {
            viewer.removeEventListener('kicanvas:sheet:change', sheetChangeHandler as EventListener)
          }
        }

        // 记录指针位置，供重叠候选弹窗定位
        const pointerHandler = (e: PointerEvent) => {
          pointerRef.current = { x: e.clientX, y: e.clientY }
        }
        const canvasEl = canvasRef.current!
        canvasEl.addEventListener('pointerdown', pointerHandler)
        removePointerListener = () => {
          canvasEl.removeEventListener('pointerdown', pointerHandler)
        }

        // 空白点击 → 清空选中。渲染器只在命中 item 时才派发 kicanvas:select，
        // 空白处点击什么都不发，所以这里用“这次点击有没有收到 select”反推：
        //   - pointerdown（capture，早于渲染器自己的处理）重置标记
        //   - click（渲染器的监听先注册，先于这里执行）检查标记
        // 这样不依赖任何延时，避免把刚选中的对象又立刻清掉。
        let down_at: { x: number; y: number; button: number } | null = null
        const on_gesture_down = (e: PointerEvent) => {
          hit_in_gesture = false
          down_at = { x: e.clientX, y: e.clientY, button: e.button }
        }
        const on_gesture_click = (e: MouseEvent) => {
          const start = down_at
          if (!start || start.button !== 0) return
          // 拖动画布平移不算点击
          if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return
          if (!hit_in_gesture) onSelect?.(null)
        }
        canvasEl.addEventListener('pointerdown', on_gesture_down, true)
        canvasEl.addEventListener('click', on_gesture_click)
        removeBlankClickListener = () => {
          canvasEl.removeEventListener('pointerdown', on_gesture_down, true)
          canvasEl.removeEventListener('click', on_gesture_click)
        }

        // PCB 重叠命中：viewer 会先派发 item=null 的 select，再派发候选列表
        if (kind === 'pcb') {
          const fitterHandler = (e: Event) => {
            const detail = (e as CustomEvent<{ items?: unknown[] }>).detail
            const items = detail?.items ?? []
            if (items.length) onMultiSelect?.(items, pointerRef.current)
          }
          viewer.addEventListener('kicanvas:fitter-selection', fitterHandler as EventListener)
          removeFitterListener = () => {
            viewer.removeEventListener('kicanvas:fitter-selection', fitterHandler as EventListener)
          }
        }

        // 默认自适应
        viewer.zoom_fit_top_item?.()
      } catch (err) {
        if (cancelled) return
        console.error('[KicadCanvas] render failed:', err)
        setError(err instanceof Error ? err.message : String(err))
      }
    }

    void run()

    return () => {
      cancelled = true
      removeSelectListener?.()
      removeSheetChangeListener?.()
      removeFitterListener?.()
      removePointerListener?.()
      removeBlankClickListener?.()
      disposeFn?.()
      viewerRef.current = null
      onReady?.(null)
    }
  }, [kind, data, sheet_path, onSelect, onSheetChange, onReady, onMultiSelect])

  if (error) {
    return (
      <div style={{ padding: 16, color: '#c00', background: '#fee', borderRadius: 8 }}>
        Canvas render failed: {error}
      </div>
    )
  }

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
        background: '#000',
      }}
    />
  )
}
