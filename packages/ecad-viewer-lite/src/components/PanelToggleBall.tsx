/**
 * 悬浮球式侧栏开关 —— 取代原来那条 22px 宽的竖向长条。
 *
 * 行为：
 *   - 水平方向固定在屏幕左 / 右边缘，不能左右拖动
 *   - 只能上下拖动，拖到位后记住高度（localStorage），默认垂直居中
 *   - 拖动超过 3px 视为拖动（不触发切换），否则视为点击切换面板
 */

import { useEffect, useRef, useState } from 'react'

const SIZE = 34
/** 球与屏幕边缘之间的间距 */
const GAP = 6
/** 离屏幕上下的最小间距 */
const MARGIN = 4
const STORAGE_PREFIX = 'ecad-lite.panel-ball-y.'

/** 球待着的横坐标：贴着屏幕的左右边缘 */
function anchor_x(side: 'left' | 'right'): number {
  return side === 'left' ? GAP : window.innerWidth - GAP - SIZE
}

function clamp_y(y: number): number {
  return Math.min(Math.max(MARGIN, y), Math.max(MARGIN, window.innerHeight - SIZE - MARGIN))
}

function read_y(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

function write_y(key: string, y: number) {
  try {
    window.localStorage.setItem(key, String(Math.round(y)))
  } catch {
    // 隐私模式写不进去，忽略
  }
}

export interface PanelToggleBallProps {
  side: 'left' | 'right'
  open: boolean
  onToggle: () => void
  label?: string
}

export function PanelToggleBall({ side, open, onToggle, label }: PanelToggleBallProps) {
  const storage_key = `${STORAGE_PREFIX}${side}`

  const [y, set_y] = useState<number>(() => {
    const saved = read_y(storage_key)
    return saved === null ? Math.round(window.innerHeight / 2 - SIZE / 2) : clamp_y(saved)
  })
  const [dragging, set_dragging] = useState(false)
  const drag_ref = useRef<{ dy: number; sy: number; moved: boolean } | null>(null)

  // 窗口高度变化时把球夹回可视区
  useEffect(() => {
    const on_resize = () => set_y((current) => clamp_y(current))
    window.addEventListener('resize', on_resize)
    return () => window.removeEventListener('resize', on_resize)
  }, [])

  const on_pointer_down = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    drag_ref.current = {
      dy: event.clientY - rect.top,
      sy: event.clientY,
      moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    set_dragging(true)
  }

  const on_pointer_move = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = drag_ref.current
    if (!drag) return
    if (!drag.moved && Math.abs(event.clientY - drag.sy) > 3) {
      drag.moved = true
    }
    if (!drag.moved) return
    set_y(clamp_y(event.clientY - drag.dy))
  }

  const on_pointer_up = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = drag_ref.current
    drag_ref.current = null
    set_dragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!drag) return

    if (!drag.moved) {
      onToggle()
      return
    }
    // 拖动结束：记住这个高度（横坐标始终贴屏幕边，不存）
    set_y((current) => {
      write_y(storage_key, current)
      return current
    })
  }

  // 箭头方向：面板开着就“往里推”，关着就“拉出来”
  const point_right = side === 'left' ? !open : open
  const chevron = point_right ? 'M4.4 2.4 8.2 6l-3.8 3.6' : 'M7.6 2.4 3.8 6l3.8 3.6'

  return (
    <button
      type="button"
      className="panel-ball"
      style={{
        left: anchor_x(side),
        top: y,
        width: SIZE,
        height: SIZE,
        cursor: dragging ? 'grabbing' : 'grab',
      }}
      title={label ?? (side === 'left' ? 'Toggle left panel' : 'Toggle right panel')}
      aria-label={label ?? (side === 'left' ? 'Toggle left panel' : 'Toggle right panel')}
      aria-pressed={open}
      onPointerDown={on_pointer_down}
      onPointerMove={on_pointer_move}
      onPointerUp={on_pointer_up}
      onPointerCancel={on_pointer_up}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onToggle()
        }
      }}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        /* 箭头不压在正中心：顺着它指的方向偏一点，视觉上更像“往这个方向推/拉” */
        style={{ display: 'block', transform: `translateX(${point_right ? 1.5 : -1.5}px)` }}
      >
        <path d={chevron} />
      </svg>
    </button>
  )
}