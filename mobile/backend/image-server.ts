// 웹뷰의 이미지 요청(/__nais/image?…)에 답하는 로컬 소켓 서버.
// 네이티브(MainActivity)가 요청을 가로채 여기로 넘기고, 여기서는 원본의 nais-image 프로토콜 핸들러를 그대로 부른다.
// HTTP를 쓰지 않는 이유: 안드로이드는 평문 HTTP를 기본으로 막는다. 형식은 한 줄 요청 → 한 줄 머리 + 본문
//   요청: "<토큰> <쿼리스트링>\n"      응답: "<상태>\t<길이>\t<content-type>\t<cache-control>\n<본문>"
import { randomBytes } from 'crypto'
import { writeFileSync } from 'fs'
import { createServer } from 'net'
import { join } from 'path'
import { dataPath } from './host'
import { protocolHandlers } from './shims/electron'

const token = randomBytes(24).toString('hex')

const server = createServer((socket) => {
  let line = ''
  socket.on('error', () => undefined)
  socket.on('data', async (chunk) => {
    line += chunk.toString('latin1')
    const end = line.indexOf('\n')
    if (end < 0) return
    socket.removeAllListeners('data')
    const [given, query = ''] = line.slice(0, end).split(' ')
    let status = 403
    let type = 'text/plain'
    let cache = ''
    let body = Buffer.alloc(0)
    try {
      const handler = protocolHandlers.get('nais-image')
      if (given === token && handler) {
        const response = await handler({ url: `nais-image://local/?${query}` })
        status = response.status
        type = response.headers.get('content-type') ?? 'application/octet-stream'
        cache = response.headers.get('cache-control') ?? ''
        body = Buffer.from(await response.arrayBuffer())
      }
    } catch {
      status = 500
    }
    socket.write(`${status}\t${body.length}\t${type}\t${cache}\n`)
    socket.end(body)
  })
})

server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  if (address && typeof address === 'object') {
    writeFileSync(join(dataPath, 'image-server.json'), JSON.stringify({ port: address.port, token }))
  }
})
