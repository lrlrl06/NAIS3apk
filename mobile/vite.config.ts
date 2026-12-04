import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = resolve(__dirname, '..')

// 폰 전용 레이아웃이 들어오기 전까지는 PC 레이아웃(최소 1080px)을 화면 폭에 맞춰 축소해 보여 준다
// 진입 스크립트를 모바일 부트스트랩으로 바꿔 끼운다. 부트스트랩이 준비를 마친 뒤 원본 main.tsx를 불러온다
const entry = {
  name: 'nais-mobile-entry',
  enforce: 'pre' as const,
  resolveId: (source: string) => (source === '/src/main.tsx' ? resolve(__dirname, 'src/boot.ts') : null)
}

// 이미지 주소(nais-image://)를 웹뷰가 같은 출처로 읽는 경로로 바꾼다. MainActivity가 가로채 내장 Node로 넘긴다
const imageUrls = {
  name: 'nais-mobile-image-urls',
  enforce: 'pre' as const,
  transform: (code: string) =>
    code.includes('nais-image://local/') ? code.replaceAll('nais-image://local/', '/__nais/image') : null
}

const viewport = {
  name: 'nais-mobile-viewport',
  transformIndexHtml: (html: string) =>
    html.replace('<head>', '<head>\n    <meta name="viewport" content="width=1080" />')
}

// Android(WebView)용 렌더러 빌드. 원본 src는 건드리지 않고 그대로 묶는다
export default defineConfig({
  root: resolve(root, 'src/renderer'),
  base: './',
  resolve: {
    alias: {
      '@renderer': resolve(root, 'src/renderer/src'),
      '@shared': resolve(root, 'src/shared')
    }
  },
  plugins: [entry, imageUrls, viewport, react(), tailwindcss()],
  build: { outDir: resolve(__dirname, 'www'), emptyOutDir: true }
})
