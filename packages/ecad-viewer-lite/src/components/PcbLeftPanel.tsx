/**
 * PCB 左侧面板 —— 对齐原 ecad-viewer-app 的 layers-panel / objects-panel / nets-panel
 *
 * 数据源：
 *   - 层列表与颜色：ecad-renderer 内部 BoardViewer.layers（LayerSet.in_ui_order / color.to_css）
 *   - 网络列表：proto 的 pcb.nets
 *
 * 可见性/透明度全部直接操作 LayerSet 的 ViewLayer，然后 viewer.draw() 重绘。
 * 同时把自身注册为 viewer.layer_visibility_ctrl，让画布拾取只命中可见层，
 * 并支撑 Nets 面板的 focus_net（内部会调用 clear_highlight / visibilities）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { boardProto } from '@huaqiu/kicad-sexpr-parser'

/** viewer 内部 Color 对象的最小结构 */
interface ViewerColorLike {
  to_css(): string
}

/** viewer 内部 ViewLayer 的最小结构 */
export interface ViewerLayerLike {
  name: string
  visible: boolean
  opacity: number
  color: ViewerColorLike
}

/** viewer 内部 LayerSet 的最小结构 */
export interface LayerSetLike {
  by_name(name: string): ViewerLayerLike | undefined
  in_ui_order(): Iterable<ViewerLayerLike>
  highlight(layer: string | null): void
  is_any_layer_highlighted(): boolean
}

/** viewer 的层可见性控制器（原项目由 layers 面板提供） */
interface LayerVisibilityCtrlLike {
  clear_highlight(): void
  readonly visibilities: Map<string, boolean>
}

/** BoardViewer 的最小结构（dist 未导出类型，这里按运行时能力声明） */
export interface BoardViewerLike {
  layers: LayerSetLike
  track_opacity: number
  via_opacity: number
  pad_opacity: number
  zone_opacity: number
  set_highlighted_track(value: boolean): void
  focus_net(num: number): void
  draw(): void
  layer_visibility_ctrl?: LayerVisibilityCtrlLike
}

type Tab = 'layers' | 'objects' | 'nets'

interface LayerRow {
  name: string
  color: string
  visible: boolean
}

/** 生成封装文字虚拟层时使用的物理层（与 LayerSet.ObjLayerNames 一致） */
const OBJ_LAYER_NAMES = ['F.Fab', 'B.Fab', 'F.SilkS', 'B.SilkS']

/** 与 LayerSet.virtual_layer_for 一致 */
const virtualLayerName = (physical: string, virtual: string) => `:${physical}:${virtual}`

/** 层预设，匹配规则与原 layers-panel 的 presets 完全一致 */
const PRESETS: { name: string; label: string; match: (layerName: string) => boolean }[] = [
  {
    name: 'front',
    label: 'Front',
    match: (n) => n.startsWith('F.') || n === 'Edge.Cuts',
  },
  {
    name: 'back',
    label: 'Back',
    match: (n) => n.startsWith('B.') || n === 'Edge.Cuts',
  },
  {
    name: 'copper',
    label: 'Copper',
    match: (n) => n.includes('.Cu') || n === 'Edge.Cuts',
  },
  {
    name: 'outer-copper',
    label: 'Outer copper',
    match: (n) => n === 'F.Cu' || n === 'B.Cu' || n === 'Edge.Cuts',
  },
  {
    name: 'inner-copper',
    label: 'Inner copper',
    match: (n) =>
      (n.includes('.Cu') && n !== 'F.Cu' && n !== 'B.Cu') || n === 'Edge.Cuts',
  },
  {
    name: 'drawings',
    label: 'Drawings',
    match: (n) =>
      !n.includes('.Cu') && !n.includes('.Mask') && !n.includes('.Paste') && !n.includes('.Adhes'),
  },
]

const TABS: { id: Tab; label: string }[] = [
  { id: 'layers', label: 'Layers' },
  { id: 'objects', label: 'Objects' },
  { id: 'nets', label: 'Nets' },
]

const ZONE_DEFAULT_OPACITY = 0.6

interface PcbLeftPanelProps {
  viewer: BoardViewerLike | null
  nets: boardProto.I_Net[]
}

export function PcbLeftPanel({ viewer, nets }: PcbLeftPanelProps) {
  const [tab, setTab] = useState<Tab>('layers')

  // Layers
  const [layers, setLayers] = useState<LayerRow[]>([])
  const [activePreset, setActivePreset] = useState<string | null>(null)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const layersRef = useRef<LayerRow[]>([])

  // Objects
  const [opacity, setOpacity] = useState({
    tracks: 1,
    vias: 1,
    pads: 1,
    zones: ZONE_DEFAULT_OPACITY,
  })
  const [highlightTrack, setHighlightTrack] = useState(true)
  const [textVisible, setTextVisible] = useState({
    reference: true,
    value: true,
    footprintText: true,
    hiddenText: false,
  })

  // Nets
  const [netFilter, setNetFilter] = useState('')
  const [activeNet, setActiveNet] = useState<number | null>(null)

  /** 从 viewer 读取层列表（含颜色/可见性） */
  const refreshLayers = useCallback(() => {
    if (!viewer) {
      setLayers([])
      return
    }
    setLayers(
      Array.from(viewer.layers.in_ui_order()).map((layer) => ({
        name: layer.name,
        color: layer.color?.to_css?.() ?? '#888',
        visible: layer.visible,
      })),
    )
  }, [viewer])

  useEffect(() => {
    refreshLayers()
    setHighlighted(null)
    setActivePreset(null)
  }, [refreshLayers])

  useEffect(() => {
    layersRef.current = layers
  }, [layers])

  // 注册为 viewer 的层可见性控制器（原项目由 layers 面板承担该角色）
  useEffect(() => {
    if (!viewer) return
    const ctrl: LayerVisibilityCtrlLike = {
      clear_highlight() {
        setHighlighted(null)
        if (viewer.layers.is_any_layer_highlighted()) viewer.layers.highlight(null)
      },
      get visibilities() {
        const map = new Map<string, boolean>()
        for (const row of layersRef.current) map.set(row.name, row.visible)
        return map
      },
    }
    viewer.layer_visibility_ctrl = ctrl
    return () => {
      viewer.layer_visibility_ctrl = undefined
    }
  }, [viewer])

  // 同步封装文字层的初始可见性
  useEffect(() => {
    if (!viewer) return
    const anyVisible = (virtual: string) =>
      OBJ_LAYER_NAMES.some((physical) => {
        const layer = viewer.layers.by_name(virtualLayerName(physical, virtual))
        return !!layer && layer.opacity !== 0
      })

    const reference = anyVisible('fp_ref')
    const value = anyVisible('fp_value')
    setTextVisible({
      reference,
      value,
      footprintText: reference || value,
      hiddenText: anyVisible('hidden_text'),
    })
  }, [viewer])

  // ========== Layers 交互 ==========

  const toggleLayerVisibility = (name: string) => {
    if (!viewer) return
    const layer = viewer.layers.by_name(name)
    if (!layer) return
    layer.visible = !layer.visible
    setActivePreset(null)
    viewer.draw()
    refreshLayers()
  }

  /** 点击层行 = 高亮该层（再点一次取消），原项目行为一致 */
  const selectLayer = (name: string) => {
    if (!viewer) return
    const layer = viewer.layers.by_name(name)
    if (!layer) return

    if (highlighted === name) {
      viewer.layers.highlight(null)
      setHighlighted(null)
    } else {
      layer.visible = true
      viewer.layers.highlight(name)
      setHighlighted(name)
    }
    setActivePreset(null)
    viewer.draw()
    refreshLayers()
  }

  const toggleAllLayers = () => {
    if (!viewer) return
    const all = Array.from(viewer.layers.in_ui_order())
    const anyVisible = all.some((layer) => layer.visible)
    for (const layer of all) layer.visible = !anyVisible
    setActivePreset(null)
    viewer.draw()
    refreshLayers()
  }

  const applyPreset = (preset: (typeof PRESETS)[number]) => {
    if (!viewer) return
    for (const layer of viewer.layers.in_ui_order()) layer.visible = preset.match(layer.name)
    setActivePreset(preset.name)
    viewer.draw()
    refreshLayers()
  }

  // ========== Objects 交互 ==========

  const applyOpacity = (key: keyof typeof opacity, value: number) => {
    if (!viewer) return
    switch (key) {
      case 'tracks':
        viewer.track_opacity = value
        break
      case 'vias':
        viewer.via_opacity = value
        break
      case 'pads':
        viewer.pad_opacity = value
        break
      case 'zones':
        viewer.zone_opacity = value
        break
    }
    setOpacity((prev) => ({ ...prev, [key]: value }))
  }

  const setVirtualOpacity = (virtual: string, visible: boolean) => {
    if (!viewer) return
    for (const physical of OBJ_LAYER_NAMES) {
      const layer = viewer.layers.by_name(virtualLayerName(physical, virtual))
      if (layer) layer.opacity = visible ? 1 : 0
    }
    viewer.draw()
  }

  const toggleText = (which: keyof typeof textVisible) => {
    if (!viewer) return
    const next = !textVisible[which]
    switch (which) {
      case 'reference':
        setVirtualOpacity('fp_ref', next)
        setTextVisible((prev) => ({ ...prev, reference: next }))
        break
      case 'value':
        setVirtualOpacity('fp_value', next)
        setTextVisible((prev) => ({ ...prev, value: next }))
        break
      case 'footprintText':
        // 总开关：同时切换 Reference / Value
        setVirtualOpacity('fp_ref', next)
        setVirtualOpacity('fp_value', next)
        setTextVisible((prev) => ({
          ...prev,
          footprintText: next,
          reference: next,
          value: next,
        }))
        break
      case 'hiddenText':
        setVirtualOpacity('hidden_text', next)
        setTextVisible((prev) => ({ ...prev, hiddenText: next }))
        break
    }
  }

  // ========== Nets 交互 ==========

  const filteredNets = useMemo(() => {
    const keyword = netFilter.trim().toLowerCase()
    if (!keyword) return nets
    return nets.filter((net) =>
      `${net.number} ${net.name}`.toLowerCase().includes(keyword),
    )
  }, [nets, netFilter])

  const selectNet = (number: number) => {
    if (!viewer || !number) return
    viewer.focus_net(number)
    setActiveNet(number)
  }

  return (
    <div style={rootStyle}>
      <div style={tabBarStyle}>
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            style={{ ...tabStyle, ...(tab === item.id ? tabActiveStyle : null) }}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'layers' && (
        <div style={contentStyle}>
          <div style={panelTitleStyle}>
            <button type="button" style={showHideAllStyle} onClick={toggleAllLayers}>
              Show/Hide all
            </button>
          </div>
          <div style={scrollStyle}>
            {layers.map((row) => (
              <div
                key={row.name}
                className="pcb-panel-row"
                data-visible={row.visible}
                data-active={highlighted === row.name}
                onClick={() => selectLayer(row.name)}
              >
                <span className="pcb-panel-swatch" style={{ background: row.color }} />
                <span className="pcb-panel-name">{row.name}</span>
                <button
                  type="button"
                  style={eyeButtonStyle}
                  title={row.visible ? 'Hide layer' : 'Show layer'}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleLayerVisibility(row.name)
                  }}
                >
                  <EyeIcon visible={row.visible} />
                </button>
              </div>
            ))}

            <div style={presetListStyle}>
              {PRESETS.map((preset) => (
                <div
                  key={preset.name}
                  className="pcb-panel-row"
                  data-visible={activePreset === preset.name}
                  onClick={() => applyPreset(preset)}
                >
                  <span className="pcb-panel-name">{preset.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'objects' && (
        <div style={scrollStyle}>
          {(
            [
              ['tracks', 'Tracks'],
              ['vias', 'Vias'],
              ['pads', 'Pads'],
              ['zones', 'Zones'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} style={sliderBlockStyle}>
              <span style={{ color: '#aaa' }}>{label}</span>
              <input
                className="pcb-panel-range"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={opacity[key]}
                onChange={(e) => applyOpacity(key, Number(e.target.value))}
              />
            </label>
          ))}

          <label style={checkboxRowStyle}>
            <input
              type="checkbox"
              checked={highlightTrack}
              onChange={(e) => {
                setHighlightTrack(e.target.checked)
                viewer?.set_highlighted_track(e.target.checked)
              }}
            />
            <span>Highlight track:</span>
          </label>

          {(
            [
              ['reference', 'Reference'],
              ['value', 'Values'],
              ['footprintText', 'Footprint Text'],
              ['hiddenText', 'Hidden Text'],
            ] as const
          ).map(([key, label]) => (
            <div
              key={key}
              className="pcb-panel-row"
              data-visible={textVisible[key]}
              onClick={() => toggleText(key)}
            >
              <span className="pcb-panel-name">{label}</span>
              <button
                type="button"
                style={eyeButtonStyle}
                title={textVisible[key] ? 'Hide' : 'Show'}
                onClick={(e) => {
                  e.stopPropagation()
                  toggleText(key)
                }}
              >
                <EyeIcon visible={textVisible[key]} />
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'nets' && (
        <div style={contentStyle}>
          <input
            style={filterInputStyle}
            type="search"
            placeholder="Filter nets"
            value={netFilter}
            onChange={(e) => setNetFilter(e.target.value)}
          />
          <div style={scrollStyle}>
            {filteredNets.map((net) => (
              <div
                key={net.number}
                className="pcb-panel-row"
                data-active={activeNet === net.number}
                data-visible={net.number !== 0}
                onClick={(e) => {
                  // 阻止冒泡到 document：viewer 在 document 上监听 click 以撤销网络高亮
                  e.stopPropagation()
                  selectNet(net.number)
                }}
              >
                <span style={netNumberStyle}>{net.number}</span>
                <span className="pcb-panel-name">{net.name}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** 与原项目 svg:visibility / svg:visibility_off 对应的眼睛图标 */
function EyeIcon({ visible }: { visible: boolean }) {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" opacity={visible ? 1 : 0.35} />
      <circle cx="12" cy="12" r="3" opacity={visible ? 1 : 0.35} />
      {!visible && <line x1="2" y1="22" x2="22" y2="2" />}
    </svg>
  )
}

const rootStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  height: '100%',
  minHeight: 0,
  overflow: 'hidden',
}

const tabBarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  height: 30,
  flexShrink: 0,
  borderBottom: '1px solid var(--panel-line)',
  /* 不要单独压深底色：让标签栏和面板共用同一条渐变，否则上半截会有一道色差 */
  background: 'transparent',
}

const tabStyle: React.CSSProperties = {
  height: '100%',
  padding: '0 10px',
  border: 'none',
  borderBottom: '2px solid transparent',
  background: 'transparent',
  color: 'var(--panel-text-faint)',
  fontSize: 12,
  cursor: 'pointer',
}

const tabActiveStyle: React.CSSProperties = {
  color: 'var(--panel-text)',
  borderBottom: '2px solid var(--panel-accent)',
}

const contentStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
}

const panelTitleStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'flex-end',
  alignItems: 'center',
  flexShrink: 0,
  height: 24,
  paddingRight: 6,
  borderBottom: '1px solid var(--panel-line)',
}

const showHideAllStyle: React.CSSProperties = {
  border: 'none',
  background: 'transparent',
  color: 'var(--panel-text-dim)',
  fontSize: 11,
  cursor: 'pointer',
}

const scrollStyle: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
  overflowX: 'hidden',
  padding: '2px 0 12px',
}

const presetListStyle: React.CSSProperties = {
  marginTop: 6,
  paddingTop: 6,
  borderTop: '1px solid var(--panel-line)',
}

const eyeButtonStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 20,
  height: 18,
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
  flexShrink: 0,
}

const sliderBlockStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  padding: '6px 8px 0',
  fontSize: 12,
}

const checkboxRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '10px 8px 4px',
  fontSize: 12,
  color: 'var(--panel-text-dim)',
  cursor: 'pointer',
}

const filterInputStyle: React.CSSProperties = {
  margin: '6px 8px',
  flexShrink: 0,
  background: 'rgba(0, 0, 0, 0.35)',
  border: '1px solid var(--panel-line-strong)',
  borderRadius: 3,
  color: 'var(--panel-text)',
  fontSize: 12,
  padding: '4px 6px',
  outline: 'none',
}

const netNumberStyle: React.CSSProperties = {
  width: 34,
  flexShrink: 0,
  color: 'var(--panel-text-faint)',
  textAlign: 'right',
}
