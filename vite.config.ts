import { fileURLToPath, URL } from 'node:url'

import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import { harnessWorkbenchAssets } from './agent-workbench/scripts/site-assets'
import { candidateOutput, harnessReleaseAssets } from './agent-workbench/scripts/release-assets'
import { candidateMode } from './agent-workbench/src/app/site-handoff'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // Backend target for dev proxy — any host:port, not hard-locked to 5001
  const proxyTarget =
    env.VITE_API_PROXY_TARGET ||
    env.CPA_BACKEND_URL ||
    'http://127.0.0.1:5001'
  const backendDev = mode === 'backend-dev'
  const candidate = mode === candidateMode
  const src = fileURLToPath(new URL('./src', import.meta.url))

  return {
    // The public app hostname is served at `/`. QEdge's origin path must map
    // `/` to the GitHub Pages project directory `/cpa-xingtu/`.
    // The legacy github.io URL redirects before Vue starts, so it does not
    // need the project-path asset base anymore.
    base: '/',
    plugins: [
      vue(),
      harnessWorkbenchAssets(candidate),
      ...(candidate ? [harnessReleaseAssets()] : []),
      // Keep backend replay screenshots focused on the product UI while
      // preserving Vue DevTools in ordinary local development.
      ...(!backendDev && !candidate ? [vueDevTools()] : []),
    ],
    ...(candidate ? {
      define: {
        'import.meta.env.VITE_API_MODE': JSON.stringify('http'),
        'import.meta.env.VITE_API_BASE_URL': JSON.stringify(''),
        'import.meta.env.VITE_PLATFORM_ORIGIN': JSON.stringify(''),
      },
      build: { outDir: candidateOutput, emptyOutDir: true },
    } : {}),
    resolve: {
      alias: [
        // Candidate artifact is a separate build of the same route. Never
        // ship a runtime user switch or bundle that page's old component.
        ...(candidate ? [{
          find: /^@\/views\/student\/AIAssistant\.vue$/,
          replacement: src + '/views/student/HarnessWorkbenchHost.vue',
        }] : []),
        { find: '@', replacement: src },
      ],
    },
    server: {
      host: backendDev ? '127.0.0.1' : undefined,
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
        },
        '/health': {
          target: proxyTarget,
          changeOrigin: true,
        },
      },
    },
  }
})
