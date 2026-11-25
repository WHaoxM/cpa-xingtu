import { createReadStream, realpathSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { artifactDir, mediaType, readWorkbenchManifest, workbenchFile, workbenchMount, workbenchPrefix } from './release-assets'

function serveWorkbench(directory: string) {
  return (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const path = (request.url ?? '').split('?')[0] ?? ''
    if (path === workbenchMount.slice(0, -1)) {
      response.writeHead(308, { Location: workbenchMount + (request.url?.slice(path.length) ?? '') }).end()
      return
    }
    if (!path.startsWith(workbenchMount)) return next()
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end()
      return
    }
    const name = path.slice(workbenchMount.length) || 'index.html'
    const type = mediaType(name)
    if (!type) {
      response.writeHead(404).end()
      return
    }
    try {
      const root = realpathSync(directory)
      if (!readWorkbenchManifest(root).has(name)) {
        response.writeHead(404).end()
        return
      }
      const file = workbenchFile(root, name)
      response.writeHead(200, {
        'Content-Type': type,
        'Content-Length': statSync(file).size,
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
      response.end('Harness 工作台构建尚未就绪。请先生成对应环境的工作台产物。')
    }
  }
}

export function harnessWorkbenchAssets(candidate: boolean): Plugin {
  return {
    name: 'cpa-harness-workbench-assets',
    configureServer(server) {
      server.middlewares.use(serveWorkbench(artifactDir))
    },
    configurePreviewServer(server) {
      if (candidate) {
        const root = resolve(server.config.root, server.config.build.outDir, workbenchPrefix)
        // Before the SPA fallback. Missing workbench files must be 404, not
        // the Vue document returned as a successful JS or HTML response.
        server.middlewares.use(serveWorkbench(root))
      }
    },
  }
}
