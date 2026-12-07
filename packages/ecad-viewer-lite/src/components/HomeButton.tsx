/**
 * 返回工程选择器的悬浮按钮
 *
 * 放在画布容器（已经是 position: relative）的左上角，浮在图纸外侧的空白处。
 *
 * 关键点：KicadCanvas 上挂着拖拽平移 / 框选 / 滚轮缩放的 pointer 事件，
 * 这些事件会从按钮所在节点向上冒泡，不拦住的话「点按钮」会顺带把画布拖一下。
 * 所以 pointerdown / mousedown / pointerup / dblclick 都统一 stopPropagation，
 * 只有 click 在停掉冒泡之后才真正触发返回。
 */

export interface HomeButtonProps {
  /** 点击后回到工程选择器 */
  on_home: () => void
  /** 按钮上的文字，默认 Projects */
  label?: string
  /** 悬停提示，默认根据 label 生成 */
  title?: string
}

export function HomeButton({ on_home, label = 'Projects', title }: HomeButtonProps) {
  const stop = (event: React.SyntheticEvent) => {
    event.stopPropagation()
  }

  return (
    <button
      type="button"
      className="home-button"
      title={title ?? `Back to project list（${label}）`}
      aria-label={title ?? 'Back to project list'}
      onPointerDown={stop}
      onPointerUp={stop}
      onMouseDown={stop}
      onDoubleClick={stop}
      onClick={(event) => {
        event.stopPropagation()
        on_home()
      }}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        style={{ display: 'block', flexShrink: 0 }}
      >
        <path d="M7.6 2.4 3.8 6l3.8 3.6" />
      </svg>
      <span className="home-button-label">{label}</span>
    </button>
  )
}
