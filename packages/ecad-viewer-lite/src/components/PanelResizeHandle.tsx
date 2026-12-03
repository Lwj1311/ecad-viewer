import { useCallback, useEffect, useState } from 'react'

/** 拖拽时至少给画布保留的宽度，避免两侧面板把画布挤没 */
const MIN_CANVAS_WIDTH = 320

function clamp(value: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, value))
}

function read_stored_width(key: string, fallback: number, min: number, max: number) {
  try {
    const raw = window.localStorage.getItem(key)
    const value = raw == null ? Number.NaN : Number(raw)
    return Number.isFinite(value) ? clamp(value, min, max) : clamp(fallback, min, max)
  } catch {
    return clamp(fallback, min, max)
  }
}

export interface PanelWidthOptions {
  /** localStorage 键，用于跨刷新记住宽度 */
  storage_key: string
  default_width: number
  min?: number
  max?: number
}

export interface PanelWidth {
  width: number
  set_width: (next: number) => void
  reset: () => void
  default_width: number
  min: number
  max: number
}

/**
 * 侧边栏宽度状态：带最小值/最大值夹紧、窗口缩放自适应，并持久化到 localStorage。
 */
export function usePanelWidth({
  storage_key,
  default_width,
  min = 160,
  max = 640,
}: PanelWidthOptions): PanelWidth {
  const [width, set_width] = useState(() =>
    read_stored_width(storage_key, default_width, min, max),
  )

  // 窗口变窄时把面板宽度夹回可用范围
  useEffect(() => {
    const on_window_resize = () => {
      set_width((current) =>
        clamp(current, min, Math.min(max, window.innerWidth - MIN_CANVAS_WIDTH)),
      )
    }
    window.addEventListener('resize', on_window_resize)
    return () => window.removeEventListener('resize', on_window_resize)
  }, [min, max])

  // 拖拽结束后再落盘，避免每帧都写 localStorage
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(storage_key, String(Math.round(width)))
      } catch {
        // 隐私模式下 localStorage 不可写，忽略即可
      }
    }, 200)
    return () => window.clearTimeout(timer)
  }, [storage_key, width])

  const reset = useCallback(() => set_width(clamp(default_width, min, max)), [
    default_width,
    min,
    max,
  ])

  return { width, set_width, reset, default_width, min, max }
}

export interface PanelResizeHandleProps {
  /** 面板在画布的哪一侧，决定拖拽方向 */
  side: 'left' | 'right'
  panel: PanelWidth
}

/**
 * 侧边栏与画布之间的竖向拖拽条。
 * 支持鼠标/触控拖拽、方向键微调（Shift 加速）、双击复位到默认宽度。
 */
export function PanelResizeHandle({ side, panel }: PanelResizeHandleProps) {
  const [dragging, set_dragging] = useState(false)

  const on_pointer_down = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()

    const start_x = event.clientX
    const start_width = panel.width
    let pending = start_width
    let frame: number | null = null

    const flush = () => {
      frame = null
      panel.set_width(Math.round(pending))
    }

    const on_pointer_move = (move_event: PointerEvent) => {
      const delta = side === 'left' ? move_event.clientX - start_x : start_x - move_event.clientX
      const limit = Math.min(panel.max, window.innerWidth - MIN_CANVAS_WIDTH)
      pending = clamp(start_width + delta, panel.min, limit)
      // 每帧最多更新一次，避免画布跟着每毫秒重绘
      if (frame == null) frame = window.requestAnimationFrame(flush)
    }

    const on_pointer_up = () => {
      if (frame != null) window.cancelAnimationFrame(frame)
      panel.set_width(Math.round(pending))
      set_dragging(false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('pointermove', on_pointer_move)
      window.removeEventListener('pointerup', on_pointer_up)
      window.removeEventListener('pointercancel', on_pointer_up)
    }

    set_dragging(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', on_pointer_move)
    window.addEventListener('pointerup', on_pointer_up)
    window.addEventListener('pointercancel', on_pointer_up)
  }

  const on_key_down = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 16
    let next: number | undefined
    if (event.key === 'ArrowLeft') {
      next = panel.width + (side === 'left' ? -step : step)
    } else if (event.key === 'ArrowRight') {
      next = panel.width + (side === 'left' ? step : -step)
    } else if (event.key === 'Home') {
      next = panel.default_width
    }
    if (next == null) return
    event.preventDefault()
    panel.set_width(clamp(next, panel.min, panel.max))
  }

  return (
    <div
      className="panel-resize-handle"
      data-dragging={dragging ? 'true' : 'false'}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'left' ? 'Resize left panel' : 'Resize right panel'}
      aria-valuenow={Math.round(panel.width)}
      aria-valuemin={panel.min}
      aria-valuemax={panel.max}
      tabIndex={0}
      title="Drag to resize (double-click to reset)"
      onPointerDown={on_pointer_down}
      onDoubleClick={() => panel.reset()}
      onKeyDown={on_key_down}
    />
  )
}