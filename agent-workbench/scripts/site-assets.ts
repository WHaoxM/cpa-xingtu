import { createReadStream, realpathSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const mount = '/harness-workbench/'
const artifactDir = fileURLToPath(new URL('../dist/', import.meta.url))
const lockFile = fileURLToPath(new URL('../upstream.lock.json', import.meta.url))
const mime: Record<string, string> = {
  css: 'text/css; charset=utf-8',
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  png: 'image/png',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  woff: 'font/woff',
  woff2: 'font/woff2',
}

// This is the integration entry on the existing dev site's origin. A final
// cutover can publish the same exact manifest. Do not treat any directory
// contents, source map, preview WebWorker, or .env as part of this mount.
export function harnessWorkbenchAssets(): Plugin {
  return {
    name: 'cpa-harness-workbench-assets',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? '').split('?')[0] ?? ''
        if (path === mount.slice(0, -1)) {
          response.writeHead(308, { Location: mount + (request.url?.slice(path.length) ?? '') })
          response.end()
          return
        }
        if (!path.startsWith(mount)) return next()
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.writeHead(405, { Allow: 'GET, HEAD' })
          response.end()
          return
        }
        const name = path.slice(mount.length) || 'index.html'
        const extension = name.split('.').pop() ?? ''
        if (!/^[\w@.-]+(?:\/[\w@.-]+)*$/.test(name) ||
            name.split('/').some(part => part === '.' || part === '..') ||
            !Object.hasOwn(mime, extension)) {
          response.writeHead(404).end()
          return
        }
        try {
          const root = realpathSync(artifactDir)
          const manifest = JSON.parse(readFileSync(resolve(root, 'build-identity.json'), 'utf8'))
          const locked = JSON.parse(readFileSync(lockFile, 'utf8'))
          if (manifest.commit !== locked.commit || !Array.isArray(manifest.files)) throw new Error('artifact revision mismatch')
          if (!manifest.files.includes(name)) {
            response.writeHead(404).end()
            return
          }
          const file = realpathSync(resolve(root, name))
          const child = relative(root, file)
          if (!child || isAbsolute(child) || child === '..' || child.startsWith('..' + sep)) throw new Error('asset is outside workbench')
          const info = statSync(file)
          if (!info.isFile()) throw new Error('missing workbench asset')
          response.writeHead(200, {
            'Content-Type': mime[extension]!,
            'Content-Length': info.size,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'SAMEORIGIN',
            'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
            'Referrer-Policy': 'same-origin',
          })
          if (request.method === 'HEAD') response.end()
          else createReadStream(file).on('error', error => response.destroy(error)).pipe(response)
        } catch {
          response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          response.end('Harness 工作台构建尚未就绪。请先在星途前端运行 npm run build:harness-workbench。')
        }
      })
    },
  }
}
