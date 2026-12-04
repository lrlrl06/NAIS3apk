import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

const root = resolve(__dirname, '..')

// 원본의 SQLite 통합 테스트를 Android용 호환 계층(better-sqlite3 → node-sqlite3-wasm)으로 돌린다
export default defineConfig({
  root,
  resolve: {
    alias: {
      '@shared': resolve(root, 'src/shared'),
      'better-sqlite3': resolve(__dirname, 'backend/shims/better-sqlite3.ts'),
      'node-sqlite3-wasm': resolve(__dirname, 'nodejs/node_modules/node-sqlite3-wasm')
    }
  },
  test: {
    include: ['tests/**/*.integration.ts'],
    pool: 'forks'
  }
})
