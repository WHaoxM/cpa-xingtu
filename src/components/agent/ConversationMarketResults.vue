<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue'
import {useRouter} from 'vue-router'
import {useAgentTaskStore} from '@/stores/agentTask'
import {useUserStore} from '@/stores/user'
import {httpGet, httpSend} from '@/api/adapters/httpAdapter'
import {readTaskEvents} from '@/api/agentTask'
import {renderMarkdown} from '@/utils/markdown'
import {appendContiguousAgentRunEvents, latestAgentRunMessage} from './agentRunEventModel'
import type {AgentRunEvent} from '@/api/agentTask'

type Source={title:string;url:string|null;published_at?:string|null}
type Item={analysis_id:string;role:string;region:string;question:string;status:'generating'|'completed'|'partial'|'incomplete';progress_run_id?:string|null;progress_message_run_id?:string|null;retryable:boolean;result:{analysis:string;sources:Source[]}|null}
type View={items:Item[];has_more:boolean}
const task=useAgentTaskStore(),user=useUserStore(),router=useRouter()
const view=ref<View|null>(null),error=ref(false)
const retrying=ref<string[]>([]),retryError=ref('')
const owner=computed(()=>user.currentUser?.id||'')
let generation=0,timer:ReturnType<typeof setTimeout>|undefined,alive=true
const progressTimelineRequests=new Set<string>(),progressTimelineCursors=new Map<string,number>()
const progressMessages=ref<Record<string,string>>({})
function stop(){if(timer)clearTimeout(timer);timer=undefined}
async function readProgressTimeline(runId:string,expected:number,session:string,account:string){
  if(progressTimelineRequests.has(runId))return
  progressTimelineRequests.add(runId)
  let cursor=progressTimelineCursors.get(runId)||0
  try{
    for(let pageNumber=0;pageNumber<50;pageNumber++){
      const response=await readTaskEvents(runId,cursor,200)
      if(!alive||expected!==generation||task.sessionId!==session||owner.value!==account)return
      const page=response.data
      if(!page||page.run?.run_id!==runId||!Number.isInteger(page.cursor)||!Number.isInteger(page.latest_seq))
        throw Error('职业分析进度记录不匹配')
      const incoming=Array.isArray(page.events)?page.events as AgentRunEvent[]:[]
      const appended=appendContiguousAgentRunEvents([],cursor,incoming)
      if(appended.gap||page.cursor!==appended.cursor)throw Error('职业分析进度记录不连续')
      const message=latestAgentRunMessage(incoming)
      if(message)progressMessages.value={...progressMessages.value,[runId]:message}
      cursor=appended.cursor
      if(!page.has_more){
        if(cursor<page.latest_seq)throw Error('职业分析进度记录尚未完整读取')
        progressTimelineCursors.set(runId,cursor)
        return
      }
      if(!incoming.length||pageNumber===49)throw Error('职业分析进度记录分页没有前进')
    }
  }catch{
    // This is a user-scoped, read-only progress projection; the analysis card
    // continues polling its authoritative status and can retry progress later.
  }finally{progressTimelineRequests.delete(runId)}
}
function ensureProgressTimelines(items:Item[],expected:number,session:string,account:string){
  for(const item of items){
    const runId=item.status==='generating'?item.progress_run_id||'':''
    if(!runId)continue
    // The market-analysis response binds this task to the authenticated
    // owner's session. The events endpoint independently enforces ownership.
    if(!progressTimelineRequests.has(runId))void readProgressTimeline(runId,expected,session,account)
    const messageRunId=item.progress_message_run_id||''
    const canReadMessageRun=messageRunId===task.activeRunId||!!task.context?.turns?.some(turn=>turn.run_id===messageRunId)
    if(messageRunId&&canReadMessageRun)void task.loadAgentRunTimeline(messageRunId)
  }
}
function progressLabel(item:Item){
  const runId=item.status==='generating'?item.progress_run_id||'':''
  const messageRunId=item.status==='generating'?item.progress_message_run_id||'':''
  return (runId&&progressMessages.value[runId])
    ||(messageRunId&&latestAgentRunMessage(task.runTimelineById[messageRunId]?.events||[]))
    ||'正在生成分析…'
}
async function read(expected:number,session:string,account:string){
  stop()
  try{
    const response=await httpGet<View>(`/api/career/market-analyses/by-session/${encodeURIComponent(session)}`)
    if(!alive||expected!==generation||task.sessionId!==session||owner.value!==account)return
    if(!response.data)throw Error('missing data')
    view.value=response.data;error.value=false
    ensureProgressTimelines(view.value.items,expected,session,account)
    if(view.value.items.some(item=>item.status==='generating'))timer=setTimeout(()=>void read(expected,session,account),2500)
  }catch{
    if(alive&&expected===generation&&task.sessionId===session&&owner.value===account)error.value=true
  }
}
watch(()=>[task.sessionId,owner.value,task.activeRunId,task.busy,task.runControlSnapshot?.status,task.context?.revision],
  ([session,account],previous)=>{
    generation++;stop()
    if(!session||!account){view.value=null;error.value=false;retryError.value='';return}
    if(previous&&(previous[0]!==session||previous[1]!==account)){view.value=null;error.value=false;retryError.value='';progressTimelineRequests.clear();progressTimelineCursors.clear();progressMessages.value={}}
    void read(generation,String(session),String(account))
  },{immediate:true})
onBeforeUnmount(()=>{alive=false;generation++;stop()})
function refresh(){if(task.sessionId&&owner.value)void read(generation,task.sessionId,owner.value)}
function explore(item:Item){
  void router.push({name:'student-career-analysis',query:{view:'exploration',role:item.role,market_analysis_id:item.analysis_id}})
}
async function retry(item:Item){
  const session=task.sessionId,account=owner.value,expected=generation
  if(!session||!account||retrying.value.includes(item.analysis_id))return
  retrying.value=[...retrying.value,item.analysis_id];retryError.value=''
  const storageKey=`market-retry:${account}:${session}:${item.analysis_id}`
  try{
    let key=sessionStorage.getItem(storageKey)
    if(!key){key=`retry_${crypto.randomUUID().replace(/-/g,'')}`;sessionStorage.setItem(storageKey,key)}
    const response=await httpSend<View>('POST',`/api/career/market-analyses/${encodeURIComponent(item.analysis_id)}/retry`,
      {session_id:session},undefined,{'Idempotency-Key':key})
    if(!response.data)throw Error('missing data')
    sessionStorage.removeItem(storageKey)
    if(!alive||task.sessionId!==session||owner.value!==account)return
    if(expected!==generation){void read(generation,session,account);return}
    view.value=response.data;error.value=false
    ensureProgressTimelines(view.value.items,expected,session,account)
    stop()
    if(view.value.items.some(row=>row.status==='generating'))timer=setTimeout(()=>void read(expected,session,account),2500)
  }catch{
    if(alive&&expected===generation&&task.sessionId===session&&owner.value===account)retryError.value='暂时无法重新生成，请稍后再试。'
  }finally{retrying.value=retrying.value.filter(id=>id!==item.analysis_id)}
}
function visibleSources(sources:Source[]){
  return sources.map((source,index)=>({source,index}))
}
</script>

<template>
 <section v-if="view?.items.length || error" class="conversation-market" aria-label="本次对话的职业分析">
  <article v-for="item in view?.items || []" :key="item.analysis_id" class="conversation-market__item">
   <div class="conversation-market__heading"><strong>职业市场分析</strong><span>{{ item.role }} · {{ item.region }}</span></div>
   <p>{{ item.question }}</p>
   <p v-if="item.status==='generating'" role="status">{{ progressLabel(item) }}</p>
   <template v-else-if="item.status==='incomplete'">
    <p role="status">本次分析未完成。</p>
    <button v-if="item.retryable" type="button" :disabled="retrying.includes(item.analysis_id)" @click="retry(item)">
     {{ retrying.includes(item.analysis_id) ? '正在重新生成…' : '重新生成' }}
    </button>
   </template>
   <template v-else-if="item.result">
    <p v-if="item.status==='partial'" role="status">当前为部分结果；未核验内容已标明，可在当前对话补充资料后继续。</p>
    <details><summary>查看分析结果</summary>
     <div class="conversation-market__answer" v-html="renderMarkdown(item.result.analysis)"/>
     <div v-if="item.result.sources.length" class="conversation-market__sources">
      <strong>参考来源</strong>
      <template v-for="row in visibleSources(item.result.sources)" :key="`${row.index}-${row.source.url}`">
       <a v-if="row.source.url && /^https?:\/\//i.test(row.source.url)" :href="row.source.url" target="_blank" rel="noopener noreferrer">来源 {{ row.index+1 }} · {{ row.source.title }}</a>
       <span v-else>来源 {{ row.index+1 }} · {{ row.source.title }}</span>
      </template>
     </div>
    </details>
    <button type="button" @click="explore(item)">在职业探索中使用这份分析</button>
   </template>
  </article>
  <p v-if="view?.has_more">这里只显示最近的分析。</p>
  <p v-if="error" role="status">分析状态暂时无法更新。 <button type="button" @click="refresh">重新读取</button></p>
  <p v-if="retryError" role="status">{{ retryError }}</p>
 </section>
</template>

<style scoped>
.conversation-market{display:grid;gap:12px;margin:16px 0;max-width:760px}
.conversation-market__item{border:1px solid var(--color-border,#ded4c8);border-radius:12px;padding:14px 16px;background:var(--color-surface,#fffdf9);font-size:14px;line-height:1.6}
.conversation-market__heading{display:flex;gap:12px;flex-wrap:wrap;align-items:baseline}.conversation-market__heading span{color:var(--color-text-secondary,#887968);font-size:12px}
.conversation-market__item p{margin:8px 0}.conversation-market__item summary{cursor:pointer;color:var(--primary-100,#c43b18)}
.conversation-market__answer{overflow-wrap:anywhere}.conversation-market__sources{display:grid;gap:4px;margin:12px 0}.conversation-market__sources a{color:var(--primary-100,#c43b18);overflow-wrap:anywhere}
.conversation-market__item button{margin-top:10px;padding:8px 12px;border:1px solid var(--color-border,#d4c5b2);border-radius:8px;background:transparent;color:var(--primary-100,#c43b18);font:inherit;cursor:pointer}
</style>
