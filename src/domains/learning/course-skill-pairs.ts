type TaggedCourse = { course_id: string; title: string; skill_tags?: readonly string[] }

/** A distinct course contributes once to each unordered pair of its skill tags. */
export function courseSkillPairs(courses: readonly TaggedCourse[], maxNodes = 12) {
  const seen = new Set<string>()
  const pairs = new Map<string, { a: string; b: string; titles: string[] }>()
  const frequencies = new Map<string, number>()
  let tagged = 0
  for (const course of courses) {
    if (seen.has(course.course_id)) continue
    seen.add(course.course_id)
    const tags = [...new Set((course.skill_tags ?? []).map(t => t.trim()).filter(Boolean))].sort()
    if (!tags.length) continue
    tagged++
    tags.forEach(tag => frequencies.set(tag, (frequencies.get(tag) ?? 0) + 1))
    tags.forEach((a, i) => {
      for (const b of tags.slice(i + 1)) {
        const key = JSON.stringify([a, b])
        const entry = pairs.get(key) ?? { a, b, titles: [] }
        entry.titles.push(course.title)
        pairs.set(key, entry)
      }
    })
  }
  const ranked = [...pairs.values()].sort((x, y) => y.titles.length - x.titles.length ||
    (frequencies.get(y.a)! + frequencies.get(y.b)!) - (frequencies.get(x.a)! + frequencies.get(x.b)!) ||
    x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
  const selected = new Set<string>()
  for (const { a, b } of ranked) {
    if (selected.size + Number(!selected.has(a)) + Number(!selected.has(b)) > maxNodes) continue
    selected.add(a); selected.add(b)
  }
  const nodes = [...selected]
  const matrix: number[][] = nodes.map(() => nodes.map(() => 0))
  const pairCourses = new Map<string, string[]>()
  for (const { a, b, titles } of ranked) {
    const i = nodes.indexOf(a), j = nodes.indexOf(b)
    if (i < 0 || j < 0) continue
    matrix[i]![j] = titles.length; matrix[j]![i] = titles.length
    pairCourses.set(`${Math.min(i, j)}-${Math.max(i, j)}`, titles)
  }
  return { nodes, matrix, pairCourses, tagged, pairCount: ranked.length }
}
