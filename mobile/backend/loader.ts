// 내장 Node가 처음 실행하는 파일. Node는 앱과 같은 프로세스에서 돌아서, 여기서 예외가 새면 앱이 통째로 꺼진다.
// 그래서 (1) 진행 단계를 파일에 남기고 (2) 오류를 붙잡아 화면으로 보내고
// (3) 지난 실행이 시작 도중에 죽었으면 이번에는 뒷단을 띄우지 않고 그 기록만 보여 준다
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import * as host from './host'

const log = join(host.dataPath, 'boot.log')
const previous = join(host.dataPath, 'boot.previous.log')
const mark = (line: string): void => {
  try {
    appendFileSync(log, `${new Date().toISOString()} ${line}\n`)
  } catch {
    // 기록은 진단용일 뿐이다
  }
}

let report: [string, string] | undefined
const fail = (title: string, body: string): void => {
  mark(`${title}: ${body}`)
  report = [title, body]
  host.send('host:error', title, body)
}
// 웹뷰가 준비되기 전에 보낸 오류는 놓칠 수 있다 — 웹뷰가 인사하면 다시 보낸다
host.on('host:hello', () => report && host.send('host:error', ...report))
process.on('uncaughtException', (error) => fail('NAIS3 오류', String((error as Error)?.stack ?? error)))
process.on('unhandledRejection', (error) => fail('NAIS3 오류', String((error as Error)?.stack ?? error)))

const crashed = existsSync(log) && !readFileSync(log, 'utf8').includes(' ready')
if (existsSync(log)) renameSync(log, previous)
if (crashed) {
  fail(
    'NAIS3: 지난 실행이 시작 도중에 꺼졌습니다',
    `아래 기록을 캡처해 전달해 주세요. 앱을 닫았다가 다시 열면 다시 시도합니다.\n\n${readFileSync(previous, 'utf8')}`
  )
  writeFileSync(log, '') // 기록을 비워 다음 실행은 정상 시도로 만든다
  rmSync(log)
} else {
  mark(`start node ${process.version} ${process.platform}/${process.arch} intl=${typeof Intl}`)
  try {
    require('./polyfills.js')
    mark('polyfills')
    ;(globalThis as { __naisMark?: typeof mark }).__naisMark = mark
    require('./app.js')
    mark('app loaded')
  } catch (error) {
    fail('NAIS3 시작 실패', String((error as Error)?.stack ?? error))
  }
}
