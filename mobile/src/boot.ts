// 모바일 진입점 — 원본 렌더러(main.tsx)를 띄우기 전에 모바일 전용 준비를 한다.
// 지금은 내장 Node 사전 점검 결과를 화면 위에 띄우는 역할만 한다
import { NodeJS } from 'capacitor-nodejs'

interface Check {
  name: string
  ok: boolean
  info: string
  ms: number
}

const box = document.createElement('pre')
box.style.cssText =
  'position:fixed;z-index:99999;left:16px;right:16px;top:16px;margin:0;padding:16px;border-radius:12px;' +
  'background:#101218;color:#e8e8ec;border:1px solid #444;font:15px/1.6 monospace;white-space:pre-wrap'
const print = (text: string): void => {
  box.textContent = `NAIS3 내장 Node 점검 (탭하면 닫힘)\n\n${text}`
}
box.onclick = () => box.remove()
print('Node 시작 대기 중...')
document.addEventListener('DOMContentLoaded', () => document.body.append(box))

const timer = setTimeout(() => print('30초 안에 Node가 응답하지 않았습니다'), 30000)
NodeJS.addListener('selftest', (event) => {
  clearTimeout(timer)
  const checks = event.args[0] as Check[]
  print(checks.map((c) => `${c.ok ? 'OK  ' : 'FAIL'} ${c.name} (${c.ms}ms)\n     ${c.info}`).join('\n'))
})
NodeJS.whenReady().then(() => {
  print('Node 시작됨, 점검 실행 중...')
  return NodeJS.send({ eventName: 'selftest:run', args: [] })
})

import('@renderer/main')
