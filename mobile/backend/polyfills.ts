// 폰용 Node(nodejs-mobile)는 ICU 없이 빌드되어 있다. 그래서
//  - /\p{L}/u 같은 유니코드 속성 정규식이 문법 오류가 되고 (리터럴은 빌드 때 풀어 쓰고, 여기서는 new RegExp를 맡는다)
//  - String.prototype.normalize 가 아무 일도 하지 않는다
// 메인 번들과 워커 번들 모두 맨 앞에서 이 파일을 불러온다
import rewritePattern from 'regexpu-core'
import unorm from 'unorm'

const flag = Symbol.for('nais.polyfills')
const scope = globalThis as unknown as Record<symbol, boolean>

if (!scope[flag]) {
  scope[flag] = true

  const Native = RegExp
  const cache = new Map<string, string>()
  const fix = (args: unknown[]): unknown[] => {
    const [pattern, flags] = args
    if (typeof pattern !== 'string' || typeof flags !== 'string') return args
    const sets = flags.includes('v') // v 플래그는 이 V8(10.2)에 아예 없다
    if (!sets && !(flags.includes('u') && /\\[pP]\{/.test(pattern))) return args
    const key = `${flags}/${pattern}`
    let rewritten = cache.get(key)
    if (rewritten === undefined) {
      rewritten = rewritePattern(pattern, flags, {
        unicodePropertyEscapes: 'transform',
        ...(sets ? { unicodeSetsFlag: 'transform' as const } : {})
      })
      cache.set(key, rewritten)
    }
    return [rewritten, sets ? flags.replace('v', 'u') : flags]
  }
  const Patched: RegExpConstructor = new Proxy(Native, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, fix(args), newTarget === Patched ? target : newTarget),
    apply: (target, _self, args) => (target as (...a: unknown[]) => RegExp)(...fix(args))
  })
  globalThis.RegExp = Patched

  if ('é'.normalize('NFD').length === 1) {
    const forms = { NFC: unorm.nfc, NFD: unorm.nfd, NFKC: unorm.nfkc, NFKD: unorm.nfkd }
    String.prototype.normalize = function (form = 'NFC') {
      const convert = forms[form as keyof typeof forms]
      if (!convert) throw new RangeError(`The normalization form should be one of NFC, NFD, NFKC, NFKD.`)
      return convert(String(this))
    }
  }
}
