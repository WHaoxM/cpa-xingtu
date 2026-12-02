import type { JobCatalogItem } from '../catalog'

export const demoJobs: JobCatalogItem[] = [
  { job_portrait_id: 'demo-web-01', publication_version: 'demo-v1', content_sha256: 'demo-web-v1',
    publication_status: 'demo', position_name: '前端工程师（演示）', vacancy_validity: 'unknown',
    portrait_json: { source_text: '维护 Vue 页面、编写 TypeScript 组件，与团队一起改进页面体验。' } },
  { job_portrait_id: 'demo-data-01', publication_version: 'demo-v1', content_sha256: 'demo-data-v1',
    publication_status: 'demo', position_name: '数据分析师（演示）', vacancy_validity: 'unknown',
    portrait_json: { source_text: '整理业务数据，使用 SQL 做分析，向团队解释结果。' } },
]
