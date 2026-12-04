import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = resolve(__dirname, '..')

// 폰 전용 레이아웃이 들어오기 전까지는 PC 레이아웃(최소 1080px)을 화면 폭에 맞춰 축소해 보여 준다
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
  plugins: [viewport, react(), tailwindcss()],
  build: { outDir: resolve(__dirname, 'www'), emptyOutDir: true }
})
