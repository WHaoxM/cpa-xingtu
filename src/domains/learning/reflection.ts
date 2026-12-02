import * as api from '@/api/career'
import { getApiMode } from '@/api/config'
import { ApiError } from '@/api/types'
import { roleTrackMap, roleSkillDefs, trackSkillDefs } from './demo/skills'

const version='demo-v1'
const directions=Object.entries(roleTrackMap).flatMap(([group,tracks])=>
  [group,...tracks.map(t=>t.label)].map(label=>({id:label,label,group})))
const options: api.ReflectionOption[]=[
  {id:'0',label:'没接触过',group:'not_started'}, {id:'25',label:'了解概念',group:'concept'},
  {id:'50',label:'能做简单任务',group:'practice'}, {id:'75',label:'可独立完成项目',group:'practice'},
  {id:'100',label:'能指导他人',group:'practice'}]
const key=(owner:string)=>'xingtu:demo:v1:reflection:'+owner
const skills=(id:string)=>trackSkillDefs[id] ?? roleSkillDefs[id as keyof typeof roleSkillDefs] ?? []
export function practiceGaps(snapshot: api.ReflectionSnapshot) {
  if(snapshot.questionnaire_version!==version) return []
  return skills(snapshot.direction.id).map(s=>({label:s.name,target:s.required,level:Number(snapshot.answers[s.id])}))
}
export async function listReflectionDirections(){
  return getApiMode()==='http'?api.listReflectionDirections():{success:true,data:{version,directions}}
}
export async function getReflectionQuestionnaire(id:string){
  if(getApiMode()==='http') return api.getReflectionQuestionnaire(id)
  const direction=directions.find(d=>d.id===id)
  if(!direction) throw new Error('演示方向不存在')
  return {success:true,data:{version,direction,options,questions:skills(id).map(s=>({id:s.id,label:s.name}))}}
}
export async function getLatestReflection(owner:string){
  if(getApiMode()==='http') return api.getLatestReflection(owner)
  const raw=sessionStorage.getItem(key(owner))
  if(!raw) throw new ApiError('暂无记录',404)
  return {success:true,data:JSON.parse(raw) as api.ReflectionRecord}
}
export async function saveSelfReflection(owner:string,body:api.ReflectionSubmission){
  if(getApiMode()==='http') return api.saveSelfReflection(body)
  const {data}=await getReflectionQuestionnaire(body.direction_id)
  if(!data || data.version!==body.questionnaire_version || !data.questions.every(q=>data.options.some(o=>o.id===body.answers[q.id]))) throw Error('请核对问卷')
  const record:api.ReflectionRecord={assessment_id:'demo:'+body.submission_id,submission_id:body.submission_id,
    created_at:new Date().toISOString(),reflection:{...data,questionnaire_version:data.version,answers:body.answers}}
  sessionStorage.setItem(key(owner),JSON.stringify(record))
  return {success:true,data:record}
}
