// 안드로이드 쪽(웹뷰·네이티브)과 주고받는 통로. Capacitor-NodeJS가 넣어 주는 bridge 모듈을 감싼다
import { channel, getDataPath } from 'bridge'

export const dataPath: string = getDataPath()

export function send(event: string, ...args: unknown[]): void {
  channel.send(event, ...args)
}

export function on(event: string, listener: (...args: never[]) => void): void {
  channel.addListener(event, listener as (...args: unknown[]) => void)
}

// 웹뷰에 일을 맡기고 답을 기다린다 (파일 선택 등)
let nextRequest = 1
const waiting = new Map<number, (value: unknown) => void>()
on('host:reply', (id: number, value: unknown) => {
  waiting.get(id)?.(value)
  waiting.delete(id)
})

export function request<T>(name: string, payload?: unknown): Promise<T> {
  const id = nextRequest++
  return new Promise<T>((resolve) => {
    waiting.set(id, resolve as (value: unknown) => void)
    send('host:request', id, name, payload)
  })
}
