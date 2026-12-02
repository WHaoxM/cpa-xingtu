import catalog from './bilibili-catalog.json'

type Video = (typeof catalog)[number]
const videos: readonly Video[] = catalog
const byUrl = new Map(videos.map(video => [video.url.replace(/\/$/, ''), video]))

export function linkedVideo(url?: string) {
  return url ? byUrl.get(url.replace(/\/$/, '')) : undefined
}

export const bilibiliCourses = videos.map(v => ({
  course_id: 'bilibili-' + v.bvid,
  title: v.title, category: v.category, topic: v.topic, skill_tags: v.skill_tags,
  category_label: v.category + ' · ' + v.topic,
  source_url: v.url, thumbnail_url: v.cover, instructor: v.uploader,
  description: 'B站视频作者：' + v.uploader, chapter_count: 0,
  cover_credit: '来自所链接视频的稿件封面；未核实再分发许可。', cover_license: null,
}))
