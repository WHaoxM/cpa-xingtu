// Inspect the module graph of the migrated layers. This is an architecture check, not a UI test.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
const src = fileURLToPath(new URL('../src/', import.meta.url))
const errors = []
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) { walk(file); continue }
    if (!/\.(?:vue|ts|css)$/.test(file)) continue
    const path = relative(src,file).split(sep).join('/')
    for (const [, spec] of readFileSync(file,'utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\bsrc\s*=\s*)['"]((?:@\/|\.\.?\/)[^'"]+)['"]/g)) {
      const target = relative(src,spec.startsWith('@/') ? join(src,spec.slice(2)) : resolve(dirname(file),spec)).split(sep).join('/')
      const forbidden = path.startsWith('shared/') ? /^(pages|domains|app|stores|api|mock|demo)\// :
        path.startsWith('domains/') ? /^(pages|app)\// : /^pages\//
      if (forbidden.test(target)) errors.push(path+' → '+target)
    }
  }
}
for (const layer of ['pages','domains','shared']) walk(join(src,layer))
if (errors.length) { console.error(errors.join('\n')); process.exitCode=1 }
