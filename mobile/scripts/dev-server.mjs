// PC 브라우저에서 모바일 빌드를 미리 보는 개발용 서버 — 폰 없이 화면 작업을 확인하려고 둔다.
// 폰과 같은 뒷단 번들(nodejs/dist)을 이 프로세스에서 띄우고, Capacitor 다리 대신 SSE/POST로 웹과 잇는다.
//   node scripts/dev-server.mjs [--port 5199] [--fake-nai]
// --fake-nai: NovelAI 대신 색 그림을 돌려주는 가짜 서버를 끼우고 예시 이미지를 몇 장 만들어 둔다 (오프라인 화면 확인용)
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const mobile = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const www = join(mobile, 'www')
const data = join(mobile, '.dev-data')
const args = process.argv.slice(2)
const port = Number(args[args.indexOf('--port') + 1]) || 5199
const require = createRequire(import.meta.url)

// ── bridge 모듈 대역 ──
const listeners = new Map()
const clients = new Set()
const taps = new Set()
const bridge = {
  channel: {
    addListener: (event, fn) => listeners.set(event, [...(listeners.get(event) ?? []), fn]),
    send(event, ...rest) {
      for (const tap of taps) tap(event, rest)
      const line = `data: ${JSON.stringify([event, ...rest])}\n\n`
      for (const client of clients) client.write(line)
    }
  },
  getDataPath: () => data
}
const emit = (event, ...rest) => (listeners.get(event) ?? []).forEach((fn) => fn(...rest))
mkdirSync(join(data, 'node_modules/bridge'), { recursive: true })
writeFileSync(join(data, 'node_modules/bridge/index.js'), 'module.exports = globalThis.__naisDevBridge')
globalThis.__naisDevBridge = bridge
process.env.NODE_PATH = join(data, 'node_modules')
require('node:module').Module._initPaths()

if (args.includes('--fake-nai')) fakeNai()
require(join(mobile, 'nodejs/dist/main.js'))
if (args.includes('--fake-nai')) void seed()

// ── 웹 서버 ──
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.wasm': 'application/wasm' }
createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/__dev/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    res.write(':ok\n\n')
    clients.add(res)
    req.on('close', () => clients.delete(res))
  } else if (url.pathname === '/__dev/send') {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      emit(...JSON.parse(body))
      res.end()
    })
  } else if (url.pathname === '/__nais/image') {
    // MainActivity.image() 와 같은 일을 한다
    const { port: imagePort, token } = JSON.parse(readFileSync(join(data, 'image-server.json'), 'utf8'))
    const socket = connect(imagePort, '127.0.0.1', () => socket.write(`${token} ${url.search.slice(1)}\n`))
    let head = Buffer.alloc(0)
    socket.on('error', () => res.writeHead(503).end())
    socket.on('data', function onData(chunk) {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf(10)
      if (end < 0) return
      socket.off('data', onData)
      const [status, , type, cache] = head.subarray(0, end).toString().split('\t')
      res.writeHead(Number(status), { 'content-type': type, ...(cache ? { 'cache-control': cache } : {}) })
      res.write(head.subarray(end + 1))
      socket.pipe(res)
    })
  } else {
    let file = join(www, decodeURIComponent(url.pathname))
    if (!file.startsWith(www) || !existsSync(file) || statSync(file).isDirectory()) file = join(www, 'index.html')
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  }
}).listen(port, '127.0.0.1', () => console.log(`NAIS3 mobile preview: http://127.0.0.1:${port}`))

// ── 가짜 NovelAI ──
function fakeNai() {
  const JSZip = require(join(mobile, '../node_modules/jszip'))
  const sharp = require(join(mobile, 'nodejs/node_modules/sharp'))
  const real = globalThis.fetch
  let n = 0
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (!url.includes('novelai.net')) return real(input, init)
    if (url.includes('/user/')) {
      const body = { tier: 3, active: true, trainingStepsLeft: { fixedTrainingStepsLeft: 9000, purchasedTrainingSteps: 0 } }
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
    }
    const { width, height } = JSON.parse(init.body).parameters
    const hue = (n++ * 67) % 360
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 55%)"/><stop offset="1" stop-color="hsl(${(hue + 80) % 360} 65% 28%)"/></linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#g)"/>
      <circle cx="${width * 0.5}" cy="${height * 0.38}" r="${width * 0.22}" fill="hsl(${(hue + 200) % 360} 80% 82%)" opacity="0.9"/>
      <rect x="${width * 0.24}" y="${height * 0.56}" width="${width * 0.52}" height="${height * 0.5}" rx="${width * 0.2}" fill="hsl(${(hue + 30) % 360} 40% 18%)" opacity="0.85"/></svg>`
    const zip = new JSZip()
    zip.file('image_0.png', await sharp(Buffer.from(svg)).png().toBuffer())
    return new Response(await zip.generateAsync({ type: 'nodebuffer' }), { headers: { 'content-type': 'binary/octet-stream' } })
  }
}

async function seed() {
  let id = 1_000_000
  const invoke = (channel, req) =>
    new Promise((done) => {
      const mine = id++
      const tap = (event, [got, , value]) => {
        if (event !== 'ipc:result' || got !== mine) return
        taps.delete(tap)
        done(value)
      }
      taps.add(tap)
      emit('ipc:invoke', mine, channel, req)
    })
  await invoke('settings:set', { key: 'onboarding_pending', value: '0' })
  await invoke('settings:set', { key: 'gen_streaming', value: '0' })
  await invoke('nai:setToken', { token: 'pst-preview' })
  const { items } = await invoke('images:list', { limit: 1, offset: 0 })
  if (items.length) return
  const request = { prompt: '1girl, solo, {{masterpiece}}, [blurry], # comment', negativePrompt: 'lowres, bad anatomy', model: 'nai-diffusion-4-5-full', width: 832, height: 1216, steps: 28, cfgScale: 5, cfgRescale: 0, sampler: 'k_euler_ancestral', noiseSchedule: 'karras', seed: 1, variety: false, qualityToggle: true, ucPreset: 0, characterPrompts: [], useCoords: false }
  await invoke('queue:enqueue', { request, count: 14 })
}
