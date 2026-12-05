// 모바일 진입점 — 원본 프리로드(src/preload)가 하던 일을 대신한다.
// window.nais 를 내장 Node의 뒷단에 이어 놓은 뒤 원본 렌더러(main.tsx)를 그대로 띄운다
import { Capacitor, registerPlugin } from '@capacitor/core'
import { NodeJS } from 'capacitor-nodejs'
import './mobile.css'

// 네이티브 쪽 도우미 (android/.../NaisHostPlugin.java)
const Host = registerPlugin<{ pickFiles(options: { multiple: boolean }): Promise<{ paths: string[] }> }>('NaisHost')

// 뒷단과 메시지를 주고받는 길. 폰에서는 Capacitor-NodeJS, PC 미리보기(scripts/dev-server.mjs)에서는 SSE/POST
interface Transport {
  ready: Promise<unknown>
  send(event: string, args: unknown[]): Promise<unknown>
  listen(event: string, handler: (args: unknown[]) => void): void
}

function deviceTransport(): Transport {
  return {
    ready: NodeJS.whenReady(),
    send: (eventName, args) => NodeJS.send({ eventName, args }),
    listen: (event, handler) => void NodeJS.addListener(event, (data) => handler(data.args))
  }
}

function previewTransport(): Transport {
  const handlers = new Map<string, (args: unknown[]) => void>()
  const source = new EventSource('/__dev/events')
  source.onmessage = (message) => {
    const [event, ...args] = JSON.parse(message.data) as [string, ...unknown[]]
    handlers.get(event)?.(args)
  }
  return {
    ready: new Promise((resolve) => source.addEventListener('open', resolve, { once: true })),
    send: (event, args) => fetch('/__dev/send', { method: 'POST', body: JSON.stringify([event, ...args]) }),
    listen: (event, handler) => void handlers.set(event, handler)
  }
}

const transport = Capacitor.isNativePlatform() ? deviceTransport() : previewTransport()

type Listener = (payload: unknown) => void
interface Pending {
  channel: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

interface Setting {
  value: string | null
}
// 폰에서 달라지는 설정 기본값: 웹 탭(<webview>)은 쓸 수 없어 늘 숨기고, 처음엔 Glass 다크 테마로 시작한다
function phoneDefault({ key }: { key: string }, res: Setting): Setting {
  if (key === 'ui_hidden_pages') {
    const hidden = res.value ? (JSON.parse(res.value) as string[]) : []
    return { ...res, value: JSON.stringify([...new Set([...hidden, 'websearch'])]) }
  }
  if (key === 'ui_theme_preset') return { ...res, value: res.value ?? 'glass' }
  if (key === 'ui_theme') return { ...res, value: res.value ?? 'dark' }
  return res
}

const listeners = new Map<string, Set<Listener>>()
const pending = new Map<number, Pending>()
let nextId = 1

const fromNode = (event: string, handler: (...args: never[]) => void): void =>
  transport.listen(event, (args) => (handler as (...a: unknown[]) => void)(...args))
const toNode = (event: string, ...args: unknown[]): Promise<void> =>
  transport.ready.then(() => void transport.send(event, args))

fromNode('ipc:result', (id: number, ok: boolean, value: unknown) => {
  const call = pending.get(id)
  if (!call) return
  pending.delete(id)
  // Electron의 ipcRenderer.invoke 와 같은 꼴의 오류 문구 — 렌더러의 처리와 맞춘다
  if (ok) call.resolve(value)
  else call.reject(new Error(`Error invoking remote method '${call.channel}': ${String(value)}`))
})
fromNode('ipc:event', (channel: string, payload: unknown) => {
  listeners.get(channel)?.forEach((listener) => listener(payload))
})

Object.assign(window, {
  nais: {
    invoke: (channel: string, req: unknown) =>
      new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { channel, resolve, reject })
        toNode('ipc:invoke', id, channel, req).catch(reject)
      }).then((res) => (channel === 'settings:get' ? phoneDefault(req as { key: string }, res as Setting) : res)),
    on(channel: string, listener: Listener) {
      const set = listeners.get(channel) ?? new Set()
      listeners.set(channel, set.add(listener))
      return () => set.delete(listener)
    }
  }
})

// ── 뒷단이 웹뷰에 맡기는 일 ──
function notice(title: string, body: string): void {
  const box = document.createElement('pre')
  box.style.cssText =
    'position:fixed;z-index:99999;left:16px;right:16px;top:16px;margin:0;padding:16px;border-radius:12px;' +
    'max-height:60vh;overflow:auto;background:#101218;color:#e8e8ec;border:1px solid #666;' +
    'font:15px/1.6 monospace;white-space:pre-wrap'
  box.textContent = `${title} (탭하면 닫힘)\n\n${body}`
  box.onclick = () => box.remove()
  document.body.append(box)
}

async function copyImage(base64: string): Promise<boolean> {
  try {
    const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob()
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    return true
  } catch {
    return false
  }
}

// 잠깐 떴다 사라지는 안내
function toast(text: string): void {
  const box = document.createElement('div')
  box.style.cssText =
    'position:fixed;z-index:99999;left:50%;bottom:48px;transform:translateX(-50%);max-width:80vw;' +
    'padding:14px 22px;border-radius:999px;background:#22252e;color:#f2f2f4;border:1px solid #555;font-size:16px'
  box.textContent = text
  document.body.append(box)
  setTimeout(() => box.remove(), 5000)
}

const requests: Record<string, (payload: never) => unknown> = {
  // 시스템 파일 선택기로 고른 파일을 앱 캐시에 복사해 그 경로를 뒷단에 넘긴다
  async 'dialog:open'({ multiple }: { multiple: boolean }) {
    try {
      const { paths } = await Host.pickFiles({ multiple })
      return { canceled: paths.length === 0, filePaths: paths }
    } catch (error) {
      notice('NAIS3', String(error))
      return { canceled: true, filePaths: [] }
    }
  },
  'clipboard:image': copyImage
}
fromNode('host:request', async (id: number, name: string, payload: never) => {
  void toNode('host:reply', id, await requests[name]?.(payload))
})
fromNode('host:error', (title: string, body: string) => notice(title, body))
fromNode('host:notice', (text: string) => toast(text))
fromNode('host:openExternal', (url: string) => void window.open(url, '_blank'))
fromNode('host:reload', () => notice('NAIS3', '변경을 적용하려면 앱을 완전히 닫았다가 다시 열어 주세요'))

// 웹뷰가 듣기 전에 뒷단이 보낸 시작 오류를 다시 받는다 (mobile/backend/loader.ts)
void toNode('host:hello')

// 프롬프트 패널 기본 폭을 줄여 이미지 자리를 넓힌다 (원본 기본값 400)
if (!localStorage.getItem('sidebar_width')) localStorage.setItem('sidebar_width', '360')

// ── Glass 테마: 원본 테마 목록에 프리셋을 더하고, 고른 프리셋을 CSS(mobile.css)가 알 수 있게 표시한다 ──
// window.nais 를 만든 뒤에 불러와야 한다 (스토어가 그것을 쓴다)
const [{ THEME_PRESETS }, { useThemeStore }, { useGenerationStore }] = await Promise.all([
  import('@renderer/lib/theme-presets'),
  import('@renderer/stores/theme-store'),
  import('@renderer/stores/generation-store')
])
THEME_PRESETS.push({
  id: 'glass',
  name: 'Glass',
  dark: {
    neutral: '#0b0c11',
    ink: '#f1f2f6',
    primary: '#f0a060',
    accent: '#f0a060',
    success: '#8fc49c',
    warning: '#d6c08a',
    error: '#dc8a80',
    info: '#9db8d0',
    syntaxKeyword: '#b4b8c6',
    syntaxComment: '#6c7080'
  }
})
const root = document.documentElement
const markPreset = (): void => void (root.dataset.preset = useThemeStore.getState().presetId)
useThemeStore.subscribe(markPreset)
markPreset()
// 유리 뒤 바탕에 지금 보고 있는 이미지(없으면 최근 이미지)의 색을 번지게 한다
useGenerationStore.subscribe((state) => {
  const item = state.history.find((h) => h.filePath === state.viewingFilePath) ?? state.history[0]
  if (item?.thumbnailUrl) root.style.setProperty('--nais-ambient', `url("${item.thumbnailUrl}")`)
  else root.style.removeProperty('--nais-ambient')
})

import('@renderer/main')
