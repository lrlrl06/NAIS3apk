// 원본 메인 프로세스(src/main)를 내장 Node(18)용으로 묶어 nodejs/dist 에 내고,
// 실행에 필요한 것(node_modules, resources)과 함께 www/nodejs 로 옮긴다
import { transformAsync } from '@babel/core'
import { build } from 'esbuild'
import { execSync } from 'node:child_process'
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const mobile = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = resolve(mobile, '..')
const project = join(mobile, 'nodejs')
const out = join(project, 'dist')
const shim = (name) => join(mobile, 'backend/shims', name)
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const options = {
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  logLevel: 'warning',
  external: ['bridge', 'sharp', '@img/*', 'node-sqlite3-wasm', 'regexpu-core', 'unorm', './polyfills.js', './app.js'],
  alias: {
    electron: shim('electron.ts'),
    'electron-updater': shim('electron-updater.ts'),
    '@electron-toolkit/utils': shim('electron-toolkit.ts'),
    'better-sqlite3': shim('better-sqlite3.ts'),
    '@shared': join(root, 'src/shared')
  },
  nodePaths: [join(mobile, 'node_modules'), join(root, 'node_modules')],
  define: { __NAIS_VERSION__: JSON.stringify(version) }
}

// electron-vite 전용 import 접미사를 흉내 낸다
const workers = new Map()
const electronVite = {
  name: 'electron-vite-suffixes',
  setup(build) {
    // ?asset: 파일 경로를 주는 접미사 — 폰에서는 창 아이콘이 쓰이지 않는다
    build.onResolve({ filter: /\?asset$/ }, (args) => ({ path: args.path, namespace: 'asset' }))
    build.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({ contents: 'module.exports = ""' }))
    // ?modulePath: 워커 스크립트를 따로 묶고 그 경로를 준다
    build.onResolve({ filter: /\?modulePath$/ }, (args) => {
      const source = resolve(args.resolveDir, args.path.replace(/\?modulePath$/, '') + '.ts')
      const name = basename(source, '.ts') + '.js'
      workers.set(name, source)
      return { path: name, namespace: 'worker' }
    })
    build.onLoad({ filter: /.*/, namespace: 'worker' }, (args) => ({
      contents: `module.exports = require('path').join(__dirname, ${JSON.stringify(args.path)})`
    }))
    // 이미지 주소를 웹뷰가 같은 출처로 읽을 수 있는 경로로 바꾼다 (MainActivity가 가로챈다)
    build.onLoad({ filter: /src[\\/]shared[\\/]thumbnail-url\.ts$/ }, (args) => ({
      contents: readFileSync(args.path, 'utf8').replaceAll('nais-image://local/', '/__nais/image'),
      loader: 'ts'
    }))
  }
}

// 폰용 Node에는 ICU가 없다 — 유니코드 속성 정규식 리터럴은 문법 오류라 여기서 문자 범위로 풀어 쓴다.
// (new RegExp 로 만드는 것은 polyfills 가 실행 중에 맡는다)
async function withoutIcu(file) {
  const { code } = await transformAsync(readFileSync(file, 'utf8'), {
    babelrc: false,
    configFile: false,
    compact: false,
    cwd: mobile,
    plugins: ['@babel/plugin-transform-unicode-sets-regex', '@babel/plugin-transform-unicode-property-regex']
  })
  writeFileSync(file, code)
}

const entry = (source, name, extra = {}) =>
  build({ ...options, entryPoints: [source], outfile: join(out, name), plugins: [electronVite], ...extra })
// 메인·워커 번들은 맨 앞에서 polyfills 를 부른다 (워커 스레드는 전역이 따로다)
const withPolyfills = { banner: { js: "require('./polyfills.js');" } }

rmSync(out, { recursive: true, force: true })
await entry(join(mobile, 'backend/loader.ts'), 'main.js')
await entry(join(mobile, 'backend/polyfills.ts'), 'polyfills.js')
await entry(join(mobile, 'backend/main.ts'), 'app.js', withPolyfills)
for (const [name, source] of workers) await entry(source, name, withPolyfills)
for (const name of ['app.js', ...workers.keys()]) await withoutIcu(join(out, name))

execSync('npm ci --force --omit=optional --no-audit --no-fund', { cwd: project, stdio: 'inherit' })
for (const name of ['tags.json', 't5_tokenizer.json', 'qwen35']) {
  cpSync(join(root, 'resources', name), join(project, 'resources', name), { recursive: true })
}
const www = join(mobile, 'www/nodejs')
rmSync(www, { recursive: true, force: true })
cpSync(project, www, { recursive: true })
console.log(`backend ${version}: main.js, app.js + ${[...workers.keys()].join(', ')}`)
