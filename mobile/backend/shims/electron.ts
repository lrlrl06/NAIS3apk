// electron 대역 — 원본 메인 프로세스 코드(src/main)를 고치지 않고 내장 Node에서 돌리기 위한 최소 구현.
// 창·메뉴처럼 폰에 없는 것은 아무 일도 하지 않고, IPC·경로·대화상자는 host를 거쳐 웹뷰와 잇는다
import { EventEmitter } from 'events'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { readFile } from 'fs/promises'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import * as host from '../host'

const noop = (): undefined => undefined
// 구현하지 않은 메서드를 불러도 죽지 않게 한다 (원작이 창 API를 더 쓰게 되어도 버틴다)
function lenient<T extends object>(target: T): T {
  return new Proxy(target, {
    get: (object, key, receiver) => (key in object ? Reflect.get(object, key, receiver) : noop)
  })
}

function writable(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true })
    const probe = join(dir, 'nais3-probe.png')
    writeFileSync(probe, '')
    rmSync(probe)
    return true
  } catch {
    return false
  }
}

// 갤러리·내 파일에서 보이도록 공용 폴더를 먼저 시도하고, 막혀 있으면 앱 전용 저장소로 물러난다
function publicDir(name: string): string {
  const shared = join('/storage/emulated/0', name)
  if (process.platform === 'android' && writable(join(shared, 'NAIS3'))) return shared
  const fallback = join(host.dataPath, name)
  mkdirSync(fallback, { recursive: true })
  return fallback
}

const paths = new Map<string, string>()
function getPath(name: string): string {
  let path = paths.get(name)
  if (!path) {
    if (name === 'pictures') path = publicDir('Pictures')
    else if (name === 'downloads' || name === 'documents' || name === 'desktop') path = publicDir('Download')
    else if (name === 'temp') path = tmpdir()
    else path = join(host.dataPath, name)
    mkdirSync(path, { recursive: true })
    paths.set(name, path)
  }
  return path
}

export const app = lenient(
  Object.assign(new EventEmitter(), {
    isPackaged: false, // 자동 업데이트(setupUpdater)를 건너뛰게 한다
    getPath,
    getAppPath: () => dirname(__dirname), // resources/ 가 번들 폴더 옆에 있다
    getVersion: () => __NAIS_VERSION__,
    getLocale: () => process.env.NAIS_LOCALE ?? 'ko',
    getName: () => 'NAIS3',
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    quit: () => void app.emit('quit'),
    relaunch: () => host.send('host:reload')
  })
)

// ── 창: 메인 창 하나만 웹뷰로 이어지고, 그 밖의 창(업그레이드 진행 창 등)은 허깨비다 ──
const windows: BrowserWindow[] = []
let markReady: () => void
const mainWindowReady = new Promise<void>((resolve) => (markReady = resolve))

const webContents = lenient(
  Object.assign(new EventEmitter(), {
    send: (channel: string, payload: unknown) => host.send('ipc:event', channel, payload),
    isDestroyed: () => false,
    getZoomFactor: () => 1
  })
)

export class BrowserWindow extends EventEmitter {
  webContents = webContents
  constructor(options: { webPreferences?: { preload?: string } } = {}) {
    super()
    if (options.webPreferences?.preload) {
      windows.push(this)
      markReady()
      ;(globalThis as { __naisMark?: (line: string) => void }).__naisMark?.('ready')
    }
    return lenient(this)
  }
  isDestroyed = (): boolean => false
  isMinimized = (): boolean => false
  static getAllWindows = (): BrowserWindow[] => windows
  static getFocusedWindow = (): BrowserWindow | null => windows[0] ?? null
}

// ── IPC: 웹뷰의 window.nais.invoke ↔ ipcMain.handle ──
type Handler = (event: { sender: typeof webContents }, req: unknown) => unknown
const handlers = new Map<string, Handler>()
export const ipcMain = lenient({
  handle: (channel: string, handler: Handler) => void handlers.set(channel, handler),
  removeHandler: (channel: string) => void handlers.delete(channel)
})

host.on('ipc:invoke', async (id: number, channel: string, req: unknown) => {
  try {
    await mainWindowReady // 핸들러는 메인 창을 만들기 직전에 등록된다
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`No handler registered for '${channel}'`)
    host.send('ipc:result', id, true, await handler({ sender: webContents }, req))
  } catch (error) {
    host.send('ipc:result', id, false, String(error))
  }
})

// ── 대화상자·외부 열기 ──
export const dialog = lenient({
  showErrorBox: (title: string, content: string) => host.send('host:error', title, content),
  showOpenDialog: (_win: unknown, options: unknown) =>
    host.request<{ canceled: boolean; filePaths: string[] }>('dialog:open', options),
  showSaveDialog: (_win: unknown, options: unknown) =>
    host.request<{ canceled: boolean; filePath?: string }>('dialog:save', options)
})

export const shell = lenient({
  openExternal: async (url: string) => host.send('host:openExternal', url),
  openPath: async () => '',
  showItemInFolder: noop
})

// ── 프로토콜: nais-image 핸들러를 받아 두었다가 이미지 서버가 쓴다 ──
type ProtocolHandler = (request: { url: string }) => Response | Promise<Response>
export const protocolHandlers = new Map<string, ProtocolHandler>()
export const protocol = lenient({
  registerSchemesAsPrivileged: noop,
  handle: (scheme: string, handler: ProtocolHandler) => void protocolHandlers.set(scheme, handler)
})

const MIME: Record<string, string> = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg' }
export const net = {
  // Node 18의 fetch는 file: 을 못 읽는다
  async fetch(url: string, init?: RequestInit): Promise<Response> {
    if (!url.startsWith('file:')) return fetch(url, init)
    const path = fileURLToPath(url)
    try {
      const type = MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'
      return new Response(await readFile(path), { headers: { 'content-type': type } })
    } catch {
      return new Response('not found', { status: 404 })
    }
  }
}

// 키체인이 없다 — 원본의 평문(base64) 폴백 경로를 탄다. 앱 전용 저장소라 다른 앱은 읽지 못한다
export const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: (): Buffer => {
    throw new Error('safeStorage is not available on Android')
  },
  decryptString: (): string => {
    throw new Error('safeStorage is not available on Android')
  }
}

// ── 클립보드: 이미지 복사는 웹뷰의 클립보드 API에 맡긴다 ──
class Image {
  constructor(private readonly data: Buffer | null) {}
  isEmpty = (): boolean => !this.data?.length
  toPNG = (): Buffer => this.data ?? Buffer.alloc(0)
}
export const nativeImage = {
  createFromBuffer: (data: Buffer) => new Image(data),
  createFromPath(path: string) {
    try {
      return new Image(readFileSync(path))
    } catch {
      return new Image(null)
    }
  }
}
export class ClipboardItem {
  constructor(readonly items: Record<string, Blob>) {}
}
export const clipboard = lenient({
  async write(items: ClipboardItem[]) {
    const blob = items[0]?.items['image/png']
    if (!blob) return
    const base64 = Buffer.from(await blob.arrayBuffer()).toString('base64')
    const done = await host.request<boolean>('clipboard:image', base64)
    if (!done) throw new Error('clipboard write failed')
  }
})

export class Notification {
  static isSupported = (): boolean => false
  show = noop
  on = noop
}

export default { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, safeStorage, nativeImage, clipboard }
