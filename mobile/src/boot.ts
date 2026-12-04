// 모바일 진입점 — 원본 프리로드(src/preload)가 하던 일을 대신한다.
// window.nais 를 내장 Node의 뒷단에 이어 놓은 뒤 원본 렌더러(main.tsx)를 그대로 띄운다
import { NodeJS } from 'capacitor-nodejs'

type Listener = (payload: unknown) => void
interface Pending {
  channel: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

const listeners = new Map<string, Set<Listener>>()
const pending = new Map<number, Pending>()
const ready = NodeJS.whenReady()
let nextId = 1

const fromNode = (event: string, handler: (...args: never[]) => void): void =>
  void NodeJS.addListener(event, (data) => (handler as (...args: unknown[]) => void)(...data.args))
const toNode = (eventName: string, ...args: unknown[]): Promise<void> =>
  ready.then(() => NodeJS.send({ eventName, args }))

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
      }),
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

const requests: Record<string, (payload: never) => unknown> = {
  // 파일 선택·저장은 아직 폰용 구현이 없다 — 취소로 답해 원본 흐름이 조용히 끝나게 한다
  'dialog:open': () => {
    notice('NAIS3', '파일 불러오기는 아직 준비 중입니다')
    return { canceled: true, filePaths: [] }
  },
  'dialog:save': () => {
    notice('NAIS3', '파일 내보내기는 아직 준비 중입니다')
    return { canceled: true }
  },
  'clipboard:image': copyImage
}
fromNode('host:request', async (id: number, name: string, payload: never) => {
  void toNode('host:reply', id, await requests[name]?.(payload))
})
fromNode('host:error', (title: string, body: string) => notice(title, body))
fromNode('host:openExternal', (url: string) => void window.open(url, '_blank'))
fromNode('host:reload', () => notice('NAIS3', '변경을 적용하려면 앱을 완전히 닫았다가 다시 열어 주세요'))

// 웹뷰가 듣기 전에 뒷단이 보낸 시작 오류를 다시 받는다 (mobile/backend/loader.ts)
void toNode('host:hello')

import('@renderer/main')
