import { getApiMode } from '@/api/config'
import { httpGet } from '@/api/adapters/httpAdapter'
import { ApiError } from '@/api/types'
import { demoJobs } from './demo/catalog'

export type JobCatalogItem = {
  portrait_id?: string
  job_portrait_id: string
  publication_version?: string
  listing_version?: string
  content_sha256?: string
  position_name: string
  source_uri?: string
  source_fetched_at?: string
  source_verified_at?: string
  reviewed_at?: string
  publication_status: 'published' | 'source_only' | string
  vacancy_validity?: 'unknown' | string
  match_eligible?: boolean
  scoring_status?: string
  source_record_id?: string
  source_record?: Record<string, unknown>
  portrait_json?: Record<string, unknown> | null
  [key: string]: unknown
}

export type JobCatalogResponse = {
  success: boolean
  status: 'complete' | 'empty' | 'partial' | 'unavailable' | string
  data: JobCatalogItem[]
  count: number
  total: number
  limit: number
  offset: number
  failed_sources?: string[]
  retry_after_seconds?: number | null
  error?: string
}

export async function listJobCatalog(query: { keyword?: string; limit?: number; offset?: number } = {}) {
  const limit = query.limit ?? 20
  const offset = query.offset ?? 0
  if (getApiMode() === 'mock') {
    const matches = demoJobs.filter(job => job.position_name.includes(query.keyword?.trim() || ''))
    const data = matches.slice(offset, offset + limit)
    return { success: true, status: matches.length ? 'complete' : 'empty', data, count: data.length, total: matches.length, offset, limit } satisfies JobCatalogResponse
  }
  const path = query.keyword?.trim() ? '/api/profile/job/search' : '/api/profile/job/list'
  return await httpGet<JobCatalogResponse>(path, {
    ...(query.keyword?.trim() ? { keyword: query.keyword.trim() } : {}),
    limit,
    offset,
  }) as unknown as JobCatalogResponse
}

export async function getJobCatalogDetail(id: string) {
  if (getApiMode() === 'mock') {
    const job = demoJobs.find(row => row.job_portrait_id === id)
    if (!job) throw new ApiError('演示场景未提供此岗位。', 404)
    return job
  }
  const response = await httpGet<JobCatalogItem>(`/api/profile/job/${encodeURIComponent(id)}`)
  if (!response.data) throw new ApiError('没有读到岗位详情，请刷新后重试。')
  return response.data
}
