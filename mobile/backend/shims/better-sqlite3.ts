// better-sqlite3 호환 계층 — Android에는 네이티브 빌드가 없어 node-sqlite3-wasm 위에 같은 API를 얹는다.
// 원본 코드가 쓰는 범위만 구현한다: prepare/exec/pragma/transaction, run/get/all/iterate, pluck/raw
import { closeSync, openSync, readSync, rmSync } from 'fs'
import { Database as Wasm, type Statement as WasmStatement } from 'node-sqlite3-wasm'

type Params = unknown[]
type Mode = 'row' | 'pluck' | 'raw'

const CACHE_LIMIT = 400
const NAMED = /[@:$][A-Za-z_][A-Za-z0-9_]*/g

// BLOB은 better-sqlite3처럼 Buffer로 돌려준다 (원본이 .toString('base64') 등을 쓴다)
function out(value: unknown): unknown {
  return value instanceof Uint8Array && !Buffer.isBuffer(value)
    ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
    : value
}

// finalize는 그 문장의 마지막 실행 오류를 다시 던진다 — 정리 단계에서는 삼킨다
function discard(statement: WasmStatement): void {
  try {
    if (!statement.isFinalized) statement.finalize()
  } catch {
    // 이미 호출자에게 전달된 오류
  }
}

// 이 VFS에는 공유 메모리가 없어 WAL 모드 파일(PC에서 가져온 DB·백업)을 그대로는 열 수 없다.
// 배타 잠금 모드에서는 WAL을 힙으로 읽을 수 있으므로, 그렇게 한 번 열어 롤백 저널 모드로 바꿔 둔다
function leaveWalMode(path: string): void {
  const header = Buffer.alloc(2)
  try {
    const fd = openSync(path, 'r')
    try {
      if (readSync(fd, header, 0, 2, 18) < 2) return
    } finally {
      closeSync(fd)
    }
  } catch {
    return // 새 파일이거나 메모리 DB
  }
  if (header[0] !== 2 && header[1] !== 2) return
  const db = new Wasm(path)
  try {
    db.exec('PRAGMA locking_mode = EXCLUSIVE')
    db.all('PRAGMA journal_mode = DELETE')
  } finally {
    db.close()
  }
  rmSync(`${path}-shm`, { force: true })
}

function shape(row: Record<string, unknown> | null | undefined, mode: Mode): unknown {
  if (!row) return undefined
  if (mode === 'pluck') return out(Object.values(row)[0])
  if (mode === 'raw') return Object.values(row).map(out)
  for (const key in row) row[key] = out(row[key])
  return row
}

class Statement {
  private mode: Mode = 'row'
  private readonly names: string[]
  readonly reader: boolean

  constructor(
    private readonly db: Database,
    readonly source: string
  ) {
    // 문자열·주석 안의 기호를 이름으로 오인하지 않게 걷어 낸 뒤 찾는다
    const bare = source.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
    this.names = [...new Set(bare.match(NAMED) ?? [])]
    this.reader = /^\s*(select|with|pragma|values|explain)\b/i.test(bare) || /\breturning\b/i.test(bare)
  }

  pluck(on = true): this {
    this.mode = on ? 'pluck' : 'row'
    return this
  }

  raw(on = true): this {
    this.mode = on ? 'raw' : 'row'
    return this
  }

  // better-sqlite3: 위치 인자를 나열하거나 배열로, 이름 인자는 접두사 없는 키의 객체로 받는다
  private bind(params: Params): unknown {
    const positional: unknown[] = []
    let named: Record<string, unknown> | undefined
    for (const p of params) {
      if (Array.isArray(p)) positional.push(...p)
      else if (p && typeof p === 'object' && !(p instanceof Uint8Array)) named = p as Record<string, unknown>
      else positional.push(p)
    }
    const fix = (v: unknown): unknown => (typeof v === 'boolean' ? Number(v) : v === undefined ? null : v)
    if (!named) return positional.map(fix)
    const bound: Record<string, unknown> = {}
    for (const name of this.names) {
      const key = name.slice(1)
      if (key in named) bound[name] = fix(named[key])
    }
    return bound
  }

  run(...params: Params): { changes: number; lastInsertRowid: number | bigint } {
    return this.db.use(this.source, (s) => s.run(this.bind(params) as never))
  }

  get(...params: Params): unknown {
    return shape(this.db.use(this.source, (s) => s.get(this.bind(params) as never)) as never, this.mode)
  }

  all(...params: Params): unknown[] {
    const rows = this.db.use(this.source, (s) => s.all(this.bind(params) as never))
    return rows.map((row) => shape(row as never, this.mode))
  }

  // 순회 도중 같은 SQL이 다시 실행될 수 있어 캐시와 분리된 문장을 따로 쓴다
  *iterate(...params: Params): IterableIterator<unknown> {
    const statement = this.db.raw.prepare(this.source)
    try {
      for (const row of statement.iterate(this.bind(params) as never)) yield shape(row as never, this.mode)
    } finally {
      discard(statement)
    }
  }
}

interface Options {
  readonly?: boolean
  fileMustExist?: boolean
}

type Transaction<F extends (...args: never[]) => unknown> = F & {
  deferred: F
  immediate: F
  exclusive: F
}

class Database {
  readonly raw: Wasm
  readonly name: string
  readonly readonly: boolean
  open = true
  private readonly cache = new Map<string, WasmStatement>()
  private depth = 0

  constructor(path = ':memory:', options: Options = {}) {
    this.name = path
    this.readonly = Boolean(options.readonly)
    leaveWalMode(path)
    this.raw = new Wasm(path, { readOnly: this.readonly, fileMustExist: options.fileMustExist })
  }

  get inTransaction(): boolean {
    return this.raw.inTransaction
  }

  // 원본은 호출마다 prepare하고 정리하지 않는다. wasm 쪽은 직접 finalize해야 하므로 SQL별로 재사용한다
  use<T>(sql: string, fn: (statement: WasmStatement) => T): T {
    let statement = this.cache.get(sql)
    if (statement) this.cache.delete(sql)
    else statement = this.raw.prepare(sql)
    this.cache.set(sql, statement)
    if (this.cache.size > CACHE_LIMIT) {
      const [oldest, stale] = this.cache.entries().next().value as [string, WasmStatement]
      this.cache.delete(oldest)
      discard(stale)
    }
    try {
      return fn(statement)
    } catch (error) {
      // 실패한 문장은 버린다 — 다시 쓰면 지난 오류가 따라온다
      this.cache.delete(sql)
      discard(statement)
      throw error
    } finally {
      // wasm 쪽은 다음 bind 때에야 reset한다. 그대로 두면 읽기 잠금이 남아 다른 연결·VACUUM·DDL을 막는다
      if (!statement.isFinalized) (statement as unknown as { _reset(): boolean })._reset()
    }
  }

  prepare(sql: string): Statement {
    // 문법 오류는 better-sqlite3처럼 prepare 시점에 던진다
    this.use(sql, () => undefined)
    return new Statement(this, sql)
  }

  exec(sql: string): this {
    this.raw.exec(sql)
    return this
  }

  pragma(source: string, options: { simple?: boolean } = {}): unknown {
    const rows = this.raw.all(`PRAGMA ${source}`) as Record<string, unknown>[]
    return options.simple ? (rows[0] ? Object.values(rows[0])[0] : undefined) : rows
  }

  transaction<F extends (...args: never[]) => unknown>(fn: F): Transaction<F> {
    const wrap = (begin: string): F =>
      ((...args: never[]) => {
        const nested = this.raw.inTransaction
        const name = `nais_sp_${this.depth}`
        this.raw.exec(nested ? `SAVEPOINT ${name}` : begin)
        this.depth++
        try {
          const result = fn(...args)
          this.raw.exec(nested ? `RELEASE ${name}` : 'COMMIT')
          return result
        } catch (error) {
          if (this.raw.inTransaction) {
            this.raw.exec(nested ? `ROLLBACK TO ${name}; RELEASE ${name}` : 'ROLLBACK')
          }
          throw error
        } finally {
          this.depth--
        }
      }) as F
    return Object.assign(wrap('BEGIN'), {
      deferred: wrap('BEGIN DEFERRED'),
      immediate: wrap('BEGIN IMMEDIATE'),
      exclusive: wrap('BEGIN EXCLUSIVE')
    })
  }

  function(name: string, ...rest: unknown[]): this {
    const fn = rest[rest.length - 1] as (...args: unknown[]) => unknown
    const options = rest.length > 1 ? (rest[0] as { deterministic?: boolean }) : undefined
    this.raw.function(name, fn as never, options)
    return this
  }

  close(): this {
    if (!this.open) return this
    for (const statement of this.cache.values()) discard(statement)
    this.cache.clear()
    this.raw.close()
    this.open = false
    return this
  }
}

export default Database
export { Database }
