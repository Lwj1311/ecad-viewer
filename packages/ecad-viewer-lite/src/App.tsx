import { useEffect, useState } from 'react'

import { buildKicadProject, type LoadedKicadProject } from '@/utils/kicad-project.ts'
import { getEntryFileFromURL } from '@/utils/url.ts'
import { SchematicPage } from '@/pages/SchematicPage.tsx'
import { PcbPage } from '@/pages/PcbPage.tsx'

type LoadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; error: string }
  | { kind: 'loaded'; project: LoadedKicadProject }

export default function App() {
  const [state, setState] = useState<LoadState>({ kind: 'idle' })

  useEffect(() => {
    const entry = getEntryFileFromURL()
    if (!entry) {
      // 没有 URL 参数时，默认跳到 demo 方便开发
      const defaultDemo = '/demos/sonde xilinx/sonde xilinx.kicad_sch'
      setState({ kind: 'loading' })
      void runBuild(defaultDemo)
      return
    }
    setState({ kind: 'loading' })
    void runBuild(entry)

    async function runBuild(url: string) {
      try {
        const project = await buildKicadProject(url)
        setState({ kind: 'loaded', project })
      } catch (err) {
        setState({
          kind: 'error',
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }, [])

  if (state.kind === 'idle' || state.kind === 'loading') {
    return <LoadingScreen message={state.kind === 'idle' ? 'Waiting for file...' : 'Loading KiCad project...'} />
  }

  if (state.kind === 'error') {
    return <ErrorScreen message={state.error} />
  }

  const { project } = state
  if (project.entryKind === 'schematic') {
    return <SchematicPage project={project} />
  }
  return <PcbPage project={project} />
}

function LoadingScreen({ message }: { message: string }) {
  return (
    <div style={centerStyle}>
      <h2>📡 ecad-viewer-lite</h2>
      <p>{message}</p>
    </div>
  )
}

function ErrorScreen({ message }: { message: string }) {
  return (
    <div style={centerStyle}>
      <h2>❌ Failed to load</h2>
      <pre style={errorPreStyle}>{message}</pre>
      <p style={{ color: '#888', fontSize: 12 }}>
        Tip: in dev mode the viewer falls back to /demos/sonde xilinx/sonde xilinx.kicad_sch
      </p>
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

const errorPreStyle: React.CSSProperties = {
  background: '#1a0a0a',
  padding: 12,
  borderRadius: 8,
  maxWidth: 500,
  whiteSpace: 'pre-wrap',
  fontFamily: 'monospace',
  color: '#e66',
}
