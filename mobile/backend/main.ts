// 안드로이드 내장 Node의 진입점 — 준비를 마친 뒤 원본 메인 프로세스 코드를 그대로 실행한다
import 'core-js/stable'
import { existsSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import * as host from './host'
import { app } from './shims/electron'
import './image-server'

// node-sqlite3-wasm은 "<db>.lock" 폴더로 잠근다. 앱이 강제 종료되면 폴더가 남아 DB가 영영 잠긴 것으로 보인다.
// 이 프로세스가 유일한 사용자이므로 시작할 때 남아 있는 잠금은 전부 지난 실행의 찌꺼기다
function clearStaleLocks(dir: string, depth = 0): void {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const path = join(dir, entry.name)
    if (entry.name.endsWith('.lock')) rmSync(path, { recursive: true, force: true })
    else if (depth < 3) clearStaleLocks(path, depth + 1)
  }
}
clearStaleLocks(app.getPath('userData'))

process.on('uncaughtException', (error) => host.send('host:error', 'NAIS3', String(error?.stack ?? error)))
process.on('unhandledRejection', (error) => console.error('unhandledRejection', error))

require('../../src/main/index')
