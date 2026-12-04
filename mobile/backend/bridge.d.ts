declare module 'bridge' {
  export const channel: {
    send(event: string, ...args: unknown[]): void
    addListener(event: string, listener: (...args: unknown[]) => void): void
  }
  export function getDataPath(): string
}
declare const __NAIS_VERSION__: string
declare module 'regexpu-core' {
  export default function rewritePattern(pattern: string, flags: string, options: Record<string, unknown>): string
}
declare module 'unorm' {
  const unorm: Record<'nfc' | 'nfd' | 'nfkc' | 'nfkd', (text: string) => string>
  export default unorm
}
