import { lstatSync, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

export const workbenchMount = '/harness-workbench/'
export const workbenchPrefix = workbenchMount.slice(1)
export const artifactDir = fileURLToPath(new URL('../dist/', import.meta.url))
export const candidateOutput = fileURLToPath(new URL('../release-candidate', import.meta.url))
const lockFile = fileURLToPath(new URL('../upstream.lock.json', import.meta.url))

const types: Record<string, string> = {
  css: 'text/css; charset=utf-8',
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  png: 'image/png',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
}

export function mediaType(name: string) {
  if (!/^[\w@.-]+(?:\/[\w@.-]+)*$/.test(name) ||
      name.split('/').some(part => part === '.' || part === '..')) return undefined
  const ext = name.split('.').pop() ?? ''
  return Object.hasOwn(types, ext) ? types[ext] : undefined
}

export function workbenchFile(root: string, name: string) {
  if (!mediaType(name)) throw new Error('Unexpected workbench asset')
  const file = realpathSync(resolve(root, name))
  const child = relative(root, file)
  if (!child || isAbsolute(child) || child === '..' || child.startsWith('..' + sep) || !statSync(file).isFile()) {
    throw new Error('Workbench asset left the manifest directory')
  }
  return file
}

export function readWorkbenchManifest(root: string): ReadonlySet<string> {
  const data = JSON.parse(readFileSync(workbenchFile(root, 'build-identity.json'), 'utf8'))
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'))
  if (data.commit !== lock.commit || !/^[a-f\d]{64}$/.test(data.artifacts) ||
      !/^[a-f\d]{16}$/.test(data.profile) || !Array.isArray(data.files) ||
      !data.files.every((name: unknown) => typeof name === 'string' && mediaType(name))) {
    throw new Error('Invalid workbench build identity')
  }
  const files = new Set<string>(data.files)
  if (files.size !== data.files.length || !['index.html', 'boot.js', 'cpa-entry.js', 'build-identity.json',
    'upstream-license.txt', 'upstream-third-party-notices.md'].every(name => files.has(name))) {
    throw new Error('Incomplete workbench release manifest')
  }
  return files
}

/** Bundle the exact local artifact into an opt-in, same-origin SPA candidate. */
export function harnessReleaseAssets(): Plugin {
  return {
    name: 'cpa-harness-release-assets',
    apply: 'build',
    configResolved(config) {
      // This candidate owns only its own replaceable output. Do not let a
      // different --outDir or Windows junction turn the build into cleanup
      // of another site or an existing development environment.
      const parent = dirname(candidateOutput)
      if (resolve(config.root, config.build.outDir) !== candidateOutput || realpathSync(parent) !== parent ||
          (existsSync(candidateOutput) && (lstatSync(candidateOutput).isSymbolicLink() ||
            realpathSync(candidateOutput) !== candidateOutput))) {
        throw new Error('Workbench candidate output is not the dedicated project directory')
      }
    },
    generateBundle() {
      const root = realpathSync(artifactDir)
      const verify = readWorkbenchManifest(root)
      for (const name of verify) {
        this.emitFile({ type: 'asset', fileName: workbenchPrefix + name, source: readFileSync(workbenchFile(root, name)) })
      }
    },
  }
}
