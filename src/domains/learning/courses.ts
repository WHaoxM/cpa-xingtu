import * as api from '@/api/learning'
import ocwCatalog from './ocw-catalog.json'
import chineseCatalog from './chinese-mooc-catalog.json'
import { bilibiliCourses } from './bilibili'
import { getApiMode } from '@/api/config'
import { mockGet } from '@/api/adapters/mockAdapter'
import type { ChapterRecord, LearningCourse, LearningChapter } from '@/api/learning'

export const publicCatalog = [
  ...bilibiliCourses.map(c => ({...c, source_group: 'B站教学视频'})),
  ...chineseCatalog.map(c => ({...c, source_group: '中文大学课程'})),
  ...ocwCatalog.map(c => ({...c, source_group: 'MIT 公开课'})),
]

export async function readCourseCatalog(q: Parameters<typeof api.readCourseCatalog>[0] & {topic?:string; sourceGroup?:string}) {
  if (getApiMode() === 'http') {
    const {topic: _topic, sourceGroup: _source, ...remote} = q
    return api.readCourseCatalog(remote)
  }
  const env = await mockGet<{ courses: LearningCourse[] }>('learning/courses.list.json')
  if (!env.success || !env.data) throw Error('演示课程目录读取失败')
  const all = q.sourceGroup ? publicCatalog.filter(c => c.source_group === q.sourceGroup) : [...publicCatalog, ...env.data.courses], counts = new Map<string,number>()
  for (const c of all) counts.set(c.category || '未分类', (counts.get(c.category || '未分类') || 0) + 1)
  const hits = all.filter(c => (!q.category || c.category === q.category) && (!q.topic || ('topic' in c && c.topic === q.topic)) && c.title.toLowerCase().includes((q.keyword || '').toLowerCase()))
  const courses = hits.slice(q.offset, q.offset+q.limit)
  return {success:true, data:{courses, count:courses.length, total:hits.length, categories:[...counts.keys()],
    category_options:[...counts].map(([value,course_count])=>({value,label:value,course_count})),
    catalog_summary:{scope:'all_courses' as const,total:all.length}}}
}
export async function readLearningCourse(id:string) {
  if (getApiMode() === 'http') return api.readLearningCourse(id)
  const external = publicCatalog.find(item => item.course_id === id)
  if (external) return {success:true,data:{...external,chapters:[] as LearningChapter[]}}
  const env = await mockGet<LearningCourse & {chapters?: (LearningChapter & {chapter_id?: string})[] }>(`learning/courses.${encodeURIComponent(id)}.json`)
  if (!env.success || !env.data) throw Error('演示课程读取失败')
  const course = env.data
  const chapters = (course.chapters || []).map((c,i) => ({...c,id:('chapter_id' in c ? String(c.chapter_id) : c.id),course_id:id,sequence:i+1}))
  return {success:true,data:{...course,chapters,chapter_count:chapters.length}}
}
function progressKey(owner:string) { return 'xingtu:demo:v1:progress:'+owner }
export async function readChapterRecords(owner:string) {
  if (getApiMode() === 'http') return api.readChapterRecords(owner)
  const saved=sessionStorage.getItem(progressKey(owner))
  if (saved) return {success:true,data:JSON.parse(saved) as ChapterRecord[]}
  const env=await mockGet<ChapterRecord[]>('learning/progress.list.json')
  if (!env.success || !env.data) throw Error('演示学习记录读取失败')
  return {success:true,data:env.data.filter(r=>r.user_id===owner)}
}
export async function writeChapter(owner:string, body:Parameters<typeof api.saveProgress>[0]) {
  if (getApiMode() === 'http') return api.saveProgress(body)
  const {data}=await readChapterRecords(owner)
  const rows=(data || []).filter(r=>r.course_id!==body.course_id || String(r.chapter_id)!==body.chapter_id)
  rows.push({...body,user_id:owner,completed:!!body.completed})
  sessionStorage.setItem(progressKey(owner),JSON.stringify(rows))
  return {success:true}
}
