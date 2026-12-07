/**
 * 工程选择器 —— 后端只有只读文件 API，所以入口由用户在这里挑：
 * 逐层浏览目录，只显示目录和 .kicad_* 文件，点开即加载。
 *
 * 点 .kicad_pro 时实际打开同名的 .kicad_sch（kicad-project 的入口是原理图/PCB）。
 */

import { useEffect, useState } from 'react'

import { listDir, type DirEntry, type DirListing } from '@/utils/file-loader.ts'

export interface ProjectPickerProps {
  on_open: (entry: string) => void
  /** 上次打开过的入口，用于“继续上次” */
  recent?: string | null
  initial_dir?: string
}

function format_size(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const KIND_LABEL: Record<string, string> = {
  pro: 'project',
  sch: 'schematic',
  pcb: 'pcb',
  sym: 'symbol lib',
  mod: 'footprint',
}

export function ProjectPicker({ on_open, recent, initial_dir = '/' }: ProjectPickerProps) {
  const [dir, set_dir] = useState(initial_dir)
  const [listing, set_listing] = useState<DirListing | null>(null)
  const [error, set_error] = useState<string | null>(null)
  const [loading, set_loading] = useState(true)

  useEffect(() => {
    let cancelled = false
    set_loading(true)
    set_error(null)
    listDir(dir)
      .then((result) => {
        if (cancelled) return
        set_listing(result)
        set_loading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        set_error(err instanceof Error ? err.message : String(err))
        set_loading(false)
      })
    return () => {
      cancelled = true
    }
  }, [dir])

  const open_entry = (entry: DirEntry) => {
    if (entry.type === 'dir') {
      set_dir(entry.path)
      return
    }
    if (entry.kind === 'pro') {
      on_open(entry.path.replace(/\.kicad_pro$/i, '.kicad_sch'))
      return
    }
    if (entry.kind === 'sch' || entry.kind === 'pcb') {
      on_open(entry.path)
    }
  }

  const segments = dir === '/' ? [] : dir.split('/').filter(Boolean)
  const parent = listing?.parent ?? null

  return (
    <div className="picker-backdrop">
      <div className="picker-card">
        <header className="picker-head">
          <div>
            <div className="picker-title">Open a KiCad project</div>
            <div className="picker-sub">Pick a .kicad_pro / .kicad_sch / .kicad_pcb from the served directory</div>
          </div>
          {recent && (
            <button type="button" className="picker-recent" onClick={() => on_open(recent)} title={recent}>
              Resume {recent.split('/').pop()}
            </button>
          )}
        </header>

        <nav className="picker-crumbs">
          <button type="button" className="picker-crumb" onClick={() => set_dir('/')}>
            Home
          </button>
          {segments.map((seg, index) => {
            const target = `/${segments.slice(0, index + 1).join('/')}`
            return (
              <span key={target} className="picker-crumb-group">
                <span className="picker-sep">/</span>
                <button type="button" className="picker-crumb" onClick={() => set_dir(target)}>
                  {seg}
                </button>
              </span>
            )
          })}
        </nav>

        <div className="picker-list">
          {loading && <div className="picker-hint">Loading…</div>}
          {error && <div className="picker-error">{error}</div>}
          {!loading && !error && parent && (
            <button type="button" className="picker-row" onClick={() => set_dir(parent)}>
              <span className="picker-icon">↑</span>
              <span className="picker-name">..</span>
            </button>
          )}
          {!loading &&
            !error &&
            listing?.entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                className="picker-row"
                onClick={() => open_entry(entry)}
                title={entry.path}
              >
                <span className="picker-icon">{entry.type === 'dir' ? '▸' : entry.kind === 'pro' ? '◇' : '·'}</span>
                <span className="picker-name">{entry.name}</span>
                {entry.type === 'file' && (
                  <span className="picker-meta">
                    {KIND_LABEL[entry.kind ?? ''] ?? ''} {format_size(entry.size)}
                  </span>
                )}
              </button>
            ))}
          {!loading && !error && listing && listing.entries.length === 0 && (
            <div className="picker-hint">This folder has no KiCad files.</div>
          )}
        </div>

        <footer className="picker-foot">
          <span>{dir}</span>
          <span className="picker-foot-hint">read-only</span>
        </footer>
      </div>
    </div>
  )
}