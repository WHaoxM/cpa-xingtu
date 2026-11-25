import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = fileURLToPath(new URL('..', import.meta.url))
const lock = JSON.parse(readFileSync(join(here, 'upstream.lock.json'), 'utf8'))

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

export function resolveWorkbenchUpstream(source) {
  const candidate = resolve(source || process.env.CPA_HARNESS_SOURCE ||
    join(here, '..', '..', '..', 'Agent', 'harness'))
  if (!existsSync(candidate)) {
    throw new Error('Harness 源码目录不存在；请将 CPA_HARNESS_SOURCE 指向锁定版本的独立 Git checkout')
  }
  const dir = realpathSync(candidate)
  const actual = git(dir, 'rev-parse', 'HEAD')
  if (actual !== lock.commit) throw new Error(`Harness 版本不符：需要 ${lock.commit}，实际为 ${actual}`)
  if (git(dir, 'status', '--porcelain', '--untracked-files=no')) {
    throw new Error('Harness checkout 有未提交的跟踪文件；不使用该工作树作为原版基线')
  }
  const info = JSON.parse(readFileSync(join(dir, 'apps/web/package.json'), 'utf8'))
  if (info.name !== '@deepseek-ai/dsh-web-frontend' || info.version !== lock.version ||
      info.license !== lock.license) {
    throw new Error('锁定提交的官方 Web 包标识、版本或许可证与预期不符')
  }
  for (const path of [lock.webEntry, lock.clientBoot, lock.connection, 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    if (!existsSync(join(dir, path))) throw new Error(`缺少上游 Web 输入：${path}`)
  }
  return {
    dir,
    commit: actual,
    version: info.version,
    referenceWebBuildPresent: existsSync(join(dir, lock.webDocument)),
  }
}

export async function verifyWorkbenchBuild(info) {
  if (!info.referenceWebBuildPresent) throw new Error('缺少上游 Web 构建，请按锁定 checkout 的说明构建。')
  // Reuse the pinned upstream digest implementation; a dist/ directory alone
  // does not identify the Vite document and separately loaded client plugins.
  const { officialClientBuildEnvironment, readClientBuildRecord } = await import(
    pathToFileURL(join(info.dir, 'scripts/client-build-environment.ts')).href
  )
  return readClientBuildRecord(info.dir, officialClientBuildEnvironment(info.dir, {
    DSH_CLIENT_COMMIT_HASH: info.commit,
  })).artifacts
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2)
    const info = resolveWorkbenchUpstream(args.find(arg => arg !== '--source-only'))
    console.log(`Harness Web ${info.version} · ${info.commit}`)
    if (!args.includes('--source-only')) {
      const artifacts = await verifyWorkbenchBuild(info)
      console.log(`上游 Web 构建摘要一致：${artifacts.fileCount} 项 · ${artifacts.sha256}`)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
