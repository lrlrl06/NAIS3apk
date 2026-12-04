// 뒷단 이식 전 사전 점검 — 앱에 내장된 Node에서 DB·이미지 처리·네트워크가 도는지 확인해 화면으로 보낸다
const { channel, getDataPath } = require('bridge')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Worker } = require('worker_threads')

async function step(out, name, fn) {
  const t = Date.now()
  try {
    out.push({ name, ok: true, info: String(await fn()), ms: Date.now() - t })
  } catch (e) {
    out.push({ name, ok: false, info: String((e && e.cause) || e).slice(0, 200), ms: Date.now() - t })
  }
}

async function selftest() {
  const out = []
  const dir = path.join(getDataPath(), 'selftest')
  await step(out, 'node', () => `${process.version} ${process.platform}/${process.arch} mem ${Math.round(os.totalmem() / 2 ** 20)}MB`)
  await step(out, 'fs', () => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'a.txt'), 'ok')
    return fs.readFileSync(path.join(dir, 'a.txt'), 'utf8') + ' ' + dir
  })
  await step(out, 'sqlite+fts5', () => {
    const { Database } = require('node-sqlite3-wasm')
    const file = path.join(dir, 'test.db')
    fs.rmSync(file, { force: true })
    const db = new Database(file)
    db.exec('CREATE VIRTUAL TABLE f USING fts5(t); CREATE TABLE n(i INTEGER PRIMARY KEY, t TEXT)')
    db.exec('BEGIN')
    const ins = db.prepare('INSERT INTO n(t) VALUES (?)')
    for (let i = 0; i < 2000; i++) ins.run(['row ' + i])
    ins.finalize()
    db.exec("INSERT INTO f VALUES('1girl, solo'),('landscape'); COMMIT")
    const hit = db.all("SELECT t FROM f WHERE f MATCH 'solo'").length
    const v = db.get('SELECT sqlite_version() v').v
    db.close()
    if (hit !== 1) throw new Error('fts5 match failed')
    return `${v}, 2000 rows`
  })
  await step(out, 'sharp(wasm)', async () => {
    const sharp = require('sharp')
    const png = await sharp({ create: { width: 1024, height: 1536, channels: 4, background: '#c2610a' } }).png().toBuffer()
    const thumb = await sharp(png).resize(256).webp().toBuffer()
    const m = await sharp(thumb).metadata()
    return `${m.format} ${m.width}x${m.height}, libvips ${sharp.versions.vips}`
  })
  await step(out, 'worker_threads', () => new Promise((resolve, reject) => {
    const w = new Worker("require('worker_threads').parentPort.postMessage(21 * 2)", { eval: true })
    w.once('message', (v) => resolve('answer ' + v))
    w.once('error', reject)
  }))
  await step(out, 'https novelai', async () => {
    const r = await fetch('https://image.novelai.net/user/subscription')
    return `HTTP ${r.status} (401이면 정상: 서버 도달, 토큰 없음)`
  })
  return out
}

channel.addListener('selftest:run', async () => channel.send('selftest', await selftest()))
