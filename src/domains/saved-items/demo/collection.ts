import type { SavedJob } from '@/types'
import { getJobCatalogDetail } from '@/domains/jobs/catalog'

const KEY = 'xingtu:demo:v1:saved-jobs'
type Changes = { added: SavedJob[]; removed: string[] }
function changes(): Changes {
  return JSON.parse(sessionStorage.getItem(KEY) || '{"added":[],"removed":[]}')
}
export function demoCollection(seed: SavedJob[]) {
  const { added, removed } = changes()
  return [...added, ...seed.map(job => ({ ...job, savedJobId: job.savedJobId || job.id }))]
    .filter(job => !removed.includes(job.savedJobId || job.id))
}
export async function saveDemoJob(id: string, version: string, digest: string) {
  const job = await getJobCatalogDetail(id)
  if (job.publication_version !== version || job.content_sha256 !== digest) throw new Error('演示资料版本已变更')
  const state = changes()
  const savedJobId = 'demo:' + id + ':' + version
  state.removed = state.removed.filter(key => key !== savedJobId)
  if (!state.added.some(row => row.savedJobId === savedJobId)) {
    state.added.unshift({ id: savedJobId, savedJobId, jobPortraitId: id, publicationVersion: version,
      publicationStatus: 'demo', jobTitle: job.position_name, publicationSnapshot: job.portrait_json,
      company: '', industry: '', salary: '', location: '', matchScore: 0, requiredSkills: [], savedAt: new Date().toISOString() })
  }
  sessionStorage.setItem(KEY, JSON.stringify(state))
  return savedJobId
}
export function removeDemoJob(key: string) {
  const state = changes()
  state.added = state.added.filter(row => row.savedJobId !== key)
  if (!state.removed.includes(key)) state.removed.push(key)
  sessionStorage.setItem(KEY, JSON.stringify(state))
}
