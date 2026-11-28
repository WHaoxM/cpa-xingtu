import { createHash } from 'node:crypto'
import { existsSync, globSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'
import { adaptHistorySettlement, adaptPendingQuestionCopy, adaptPresentHostAddress, adaptRunningStatusCopy, browserPackages, optionalUnusedSlots } from './browser-profile.mjs'
import { resolveWorkbenchUpstream, verifyWorkbenchBuild } from './check-upstream.mjs'
import { adaptWorkspaceFreeSession } from './workspace-free-session.mjs'

const project = fileURLToPath(new URL('..', import.meta.url))
const site = resolve(project, '..')
const source = resolveWorkbenchUpstream()
const builds = await verifyWorkbenchBuild(source)
const upstream = (path) => pathToFileURL(join(source.dir, path)).href
const { bootInjections, orderByModuleGraph } = await import(upstream('packages/client/modules/lib/index.js'))
const { parseDshClient, parseBootManifest, stripClientSuffix } = await import(
  upstream('packages/client/modules/src/client/manifest.ts')
)
const { PLATFORM_MODULES } = await import(upstream('packages/client/web/src/platform.ts'))
const extensionId = '@cpa/harness-workbench'
const featureStyles = [
  ['features/branding', 'xingtu-workbench.css', 'mascot.ts'],
  ['features/branding', 'glow-cloud.css'],
  ['features/deliverables', 'career-panel.css'],
  ['features/execution', 'run-panel.css'],
  ['features/resources', 'reference-dock.css'],
]
const bootstrap = '@deepseek-ai/dsh-client-modules'
const dist = join(project, 'dist')
const original = join(source.dir, 'apps/web/dist')
const scriptFile = (id) => `plugins/${id}/client.js`
const shortHash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const escapedJson = (value) => JSON.stringify(value).replaceAll('<', '\\u003c')

function confined(root, file) {
  const actual = realpathSync(file)
  const child = relative(root, actual)
  if (!child || isAbsolute(child) || child === '..' || child.startsWith('../') || child.startsWith('..\\')) {
    throw new Error(`Workbench build input leaves its expected source: ${file}`)
  }
  return actual
}

const files = new Map()
function add(name, bytes) {
  if (files.has(name)) throw new Error(`Duplicate workbench artifact: ${name}`)
  files.set(name, bytes)
}
function from(root, path) {
  return readFileSync(confined(realpathSync(root), join(root, path)))
}
function cleanJs(bytes) {
  return bytes.toString('utf8').replace(/(?:\r?\n)?\/\/# sourceMappingURL=[^\r\n]*(?:\r?\n)?$/, '') + '\n'
}

const rows = browserPackages.map(path => {
  const dir = join(source.dir, 'packages', path)
  const pkg = JSON.parse(from(dir, 'package.json'))
  const spec = parseDshClient(pkg.name, pkg.dsh?.client)
  const entry = pkg.exports?.['./client']
  const browser = typeof entry === 'string' ? entry : entry?.browser ?? entry?.default
  if (!/^@deepseek-ai\/dsh-[a-z\d-]+$/.test(pkg.name) || spec?.platform !== 'web' ||
      !['./lib/client.js', './lib/client.browser.js'].includes(browser)) {
    throw new Error(`Unsupported browser entry at ${path}`)
  }
  const main = adaptPresentHostAddress(pkg.name, adaptHistorySettlement(pkg.name, adaptRunningStatusCopy(pkg.name,
    adaptPendingQuestionCopy(pkg.name, adaptWorkspaceFreeSession(pkg.name, cleanJs(from(dir, browser)))))))
  const inject = spec.inject?.filter(dep => !optionalUnusedSlots.get(pkg.name)?.has(dep))
  const rev = shortHash(main)
  if (!main.includes('window.__ModuleLoader__.load(')) throw new Error(`Missing browser factory: ${pkg.name}`)
  const prefix = `plugins/${pkg.name}/`
  add(scriptFile(pkg.name), main)
  for (const file of globSync('lib/client.*.js', { cwd: dir })) {
    const chunk = file.replaceAll('\\', '/').split('/').at(-1)
    if (!/^client\.[\w.-]+\.js$/.test(chunk) || /^client\.node(?:\.|$)/.test(chunk) ||
        chunk === 'client.browser.js') continue
    add(`${prefix}${chunk}`, cleanJs(from(dir, file)))
  }
  const assetPattern = pkg.exports?.['./assets/*']
  if (assetPattern) {
    if (assetPattern !== './lib/assets/*') throw new Error(`Unsupported asset export for ${pkg.name}`)
    for (const file of globSync('lib/assets/**/*', { cwd: dir })) {
      if (!statSync(join(dir, file)).isFile()) continue
      const name = file.replaceAll('\\', '/').slice('lib/assets/'.length)
      if (!/\.(?:css|woff2?|ttf|otf|png|jpe?g|gif|webp|svg|json|wasm)$/i.test(name)) {
        throw new Error(`Unexpected workbench asset type: ${pkg.name}/${name}`)
      }
      add(`${prefix}assets/${name}`, from(dir, file))
    }
  }
  return {
    id: pkg.name,
    // Preserve the URL grammar used by the pinned loader to derive lazy
    // chunk addresses. The browser carrier resolves combos locally.
    url: `plugins/??${pkg.name}/client.js&rev=${rev}`,
    rev,
    ...(inject?.length ? { inject } : {}),
    ...(spec.external?.length ? { external: spec.external } : {}),
    ...(spec.immediately ? { immediately: true } : {}),
  }
})

// Our extension factory lives in cpa-entry.js. The installer registers it
// in the original parser queue before handing off to AppWebEntry.
const extensionInputs = ['app/workbench-extension.ts', 'app/site-handoff.ts', 'integration/harness/slots.ts',
  'features/execution/task-revision.ts']
for (const [dir, file, source = file.replace(/\.css$/, '.ts')] of featureStyles) {
  add(file, from(project, `src/${dir}/${file}`))
  extensionInputs.push(`${dir}/${file}`, `${dir}/${source}`)
}
rows.push({
  id: extensionId,
  url: 'cpa-entry.js',
  rev: shortHash(Buffer.concat([
    ...extensionInputs.map(path => from(project, `src/${path}`)),
    from(site, 'src/assets/animations/robot-idle.json'),
  ])),
  inject: ['@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-client-ui-sidebar-right',
    '@deepseek-ai/dsh-client-ui-session', '@deepseek-ai/dsh-client-ui-sidebar'],
  external: ['react', '@deepseek-ai/dsh-client-ui-primitives'],
})
const ids = new Set(rows.map(row => row.id))
for (const row of rows) {
  for (const dep of row.inject ?? []) {
    if (!ids.has(dep)) throw new Error(`Browser profile needs ${dep} for ${row.id}`)
  }
  for (const spec of row.external ?? []) {
    if (!ids.has(stripClientSuffix(spec)) && !PLATFORM_MODULES.includes(spec)) {
      throw new Error(`Browser profile needs external ${spec} for ${row.id}`)
    }
  }
}
const entries = orderByModuleGraph(rows)
const batches = entries.map(({ id, rev }) => ({
  phase: id === bootstrap ? 'bootstrap' : 'application',
  url: id === extensionId ? 'cpa-entry.js' : scriptFile(id),
  rev,
  entries: [id],
}))
const graph = {
  rev: shortHash(JSON.stringify(entries)),
  release: { version: source.version, commit: source.commit },
  entries,
  batches,
}
parseBootManifest(graph)

// Use upstream's real registration queue and static singleton table. Only
// inject rows generated from the local allowlist, not from a served Host HTML.
const queue = bootInjections(graph).find(row => row.kind === 'script' && row.placement === 'head')
if (!queue) throw new Error('Upstream boot injection did not supply a parser registration queue')
add('boot.js', `${queue.text}\nglobalThis.__DSH_BOOT__ = ${escapedJson(graph)};\n`)

const originalHtml = from(original, 'index.html').toString('utf8')
const shellModule = originalHtml.match(/<script type="module" crossorigin src="(\.\/assets\/[a-zA-Z\d_.-]+\.js)"><\/script>/)?.[1]
if (!shellModule) throw new Error('Cannot identify the entry module of the pinned original Web application')
for (const file of globSync('assets/*', { cwd: original })) {
  const path = file.replaceAll('\\', '/')
  if (!/\.(?:js|css|woff2?|png|svg)$/i.test(path)) continue
  const bytes = from(original, file)
  add(path, path.endsWith('.js') ? cleanJs(bytes) : bytes)
}
const originalLinks = originalHtml.match(/<link rel="(?:stylesheet|modulepreload)"[^>]+>/g) ?? []
for (const link of originalLinks) {
  const path = link.match(/href="\.\/(assets\/[a-zA-Z\d_.-]+)"/)?.[1]
  if (!path || !files.has(path)) throw new Error(`Unstaged upstream stylesheet or module preload: ${link}`)
}
const index = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>星途 · Agent 工作台</title>
${originalLinks.join('\n')}
${featureStyles.map(([, file]) => `<link rel="stylesheet" href="./${file}">`).join('\n')}
<script src="./boot.js"></script>
<script src="./${scriptFile(bootstrap)}"></script>
<script type="module" src="./cpa-entry.js" data-shell="${shellModule}"></script>
</head>
<body><div id="root" role="main"></div></body>
</html>
`
add('index.html', index)
add('upstream-license.txt', from(source.dir, 'LICENSE'))
add('upstream-third-party-notices.md', from(source.dir, 'THIRD_PARTY_NOTICES.md'))
add('build-identity.json', JSON.stringify({
  commit: source.commit,
  artifacts: builds.sha256,
  profile: graph.rev,
  files: [...files.keys(), 'build-identity.json', 'cpa-entry.js'].sort(),
}, null, 2) + '\n')
if (existsSync(dist) && realpathSync(dist) !== dist) throw new Error('Workbench output must not be a junction')

await build({
  root: project,
  configFile: false,
  publicDir: false,
  envDir: site,
  mode: process.argv[2] ?? 'backend-dev',
  // This independent document has no mock backend, even when the rest of
  // the application is built for its separate fixture-only demonstration.
  define: {
    'import.meta.env.VITE_API_MODE': JSON.stringify('http'),
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(''),
  },
  resolve: { alias: { '@': join(site, 'src') } },
  build: {
    outDir: dist,
    emptyOutDir: false,
    lib: { entry: join(project, 'src/app/install.ts'), formats: ['es'], fileName: () => 'cpa-entry.js' },
  },
  plugins: [{
    name: 'cpa-harness-pinned-bundles',
    generateBundle() {
      for (const [fileName, bytes] of files) this.emitFile({ type: 'asset', fileName, source: bytes })
    },
  }],
})
console.log(`Prepared the CPA-owned Harness Web document: ${browserPackages.length} original browser plugins + 1 CPA extension · ${source.commit}`)
