import { useCallback, useEffect, useState } from 'react'

import { buildKicadProject, type LoadedKicadProject } from '@/utils/kicad-project.ts'
import { getEntryFileFromURL } from '@/utils/url.ts'
import { ProjectPicker } from '@/components/ProjectPicker.tsx'
import { SchematicPage } from '@/pages/SchematicPage.tsx'
import { PcbPage } from '@/pages/PcbPage.tsx'

const LAST_ENTRY_KEY = 'ecad-lite:last-entry'

type LoadState =
  | { kind: 'picker' }
  | { kind: 'loading'; entry: string }
  | { kind: 'error'; error: string; entry?: string }
  | { kind: 'loaded'; project: LoadedKicadProject }

function read_recent(): string | null {
  try {
    return window.localStorage.getItem(LAST_ENTRY_KEY)
  } catch {
    return null
  }
}

/** 把当前打开的入口写回地址栏，保证刷新/分享都能复现；null 表示回到选择器 */
function sync_url(entry: string | null) {
  try {
    const url = new URL(window.location.href)
    if (entry) url.searchParams.set('file', entry)
    else url.searchParams.delete('file')
    window.history.replaceState(null, '', url.toString())
  } catch {
    // 地址栏不可写（如某些嵌入式 webview），不影响加载
  }
}

export default function App() {
  const [state, set_state] = useState<LoadState>({ kind: 'picker' })
  const [recent, set_recent] = useState<string | null>(() => read_recent())

  /** 回到工程选择器：清掉地址栏的 ?file=，再把状态切回 picker。
   *  渲染页的返回按钮、错误页的「重选工程」共用这一处，避免两套逻辑走歪。 */
  const go_home = useCallback(() => {
    sync_url(null)
    set_state({ kind: 'picker' })
  }, [])

  const open = useCallback((entry: string) => {
    set_state({ kind: 'loading', entry })
    buildKicadProject(entry)
      .then((project) => {
        set_state({ kind: 'loaded', project })
        try {
          window.localStorage.setItem(LAST_ENTRY_KEY, entry)
        } catch {
          // 隐私模式写不进去，忽略
        }
        set_recent(entry)
        sync_url(entry)
      })
      .catch((err: unknown) => {
        set_state({ kind: 'error', error: err instanceof Error ? err.message : String(err), entry })
      })
  }, [])

  useEffect(() => {
    // 带 ?file= 时直接打开，保证深链可用；否则进选择器（有历史记录时给出“继续上次”）
    const entry = getEntryFileFromURL()
    if (entry) open(entry)
  }, [open])

  if (state.kind === 'picker') {
    return <ProjectPicker on_open={open} recent={recent} />
  }

  if (state.kind === 'loading') {
    return <LoadingScreen message={`Loading ${state.entry.split('/').pop() ?? ''}…`} />
  }

  if (state.kind === 'error') {
    return (
      <ErrorScreen
        message={state.error}
        entry={state.entry}
        on_retry={state.entry ? () => open(state.entry!) : undefined}
        on_pick={go_home}
      />
    )
  }

  const { project } = state
  if (project.entryKind === 'schematic') {
    return <SchematicPage project={project} on_home={go_home} />
  }
  return <PcbPage project={project} on_home={go_home} />
}

function LoadingScreen({ message }: { message: string }) {
  return (
    <div style={centerStyle}>
      <h2>📡 ecad-viewer-lite</h2>
      <p>{message}</p>
    </div>
  )
}

function ErrorScreen({
  message,
  entry,
  on_retry,
  on_pick,
}: {
  message: string
  entry?: string
  on_retry?: () => void
  on_pick: () => void
}) {
  return (
    <div style={centerStyle}>
      <h2>❌ Failed to load</h2>
      {entry && <p style={entryStyle}>{entry}</p>}
      <pre style={errorPreStyle}>{message}</pre>
      <div style={buttonRowStyle}>
        {on_retry && (
          <button type="button" style={buttonStyle} onClick={on_retry}>
            Retry
          </button>
        )}
        <button type="button" style={buttonStyle} onClick={on_pick}>
          Choose another project
        </button>
      </div>
    </div>
  )
}

const centerStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  height: '100vh',
  gap: 16,
  fontFamily: 'system-ui, sans-serif',
  background: '#000',
  color: '#ccc',
}

const entryStyle: React.CSSProperties = {
  margin: 0,
  fontFamily: 'ui-monospace, monospace',
  fontSize: 12,
  color: '#7fd8ec',
}

const errorPreStyle: React.CSSProperties = {
  background: '#1a0a0a',
  padding: 12,
  borderRadius: 8,
  maxWidth: 560,
  whiteSpace: 'pre-wrap',
  fontFamily: 'monospace',
  color: '#e66',
}

const buttonRowStyle: React.CSSProperties = {
  display: 'flex',
  gap: 10,
}

const buttonStyle: React.CSSProperties = {
  padding: '7px 14px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.18)',
  background: 'rgba(255,255,255,0.06)',
  color: '#dbe6f2',
  fontSize: 13,
  cursor: 'pointer',
}