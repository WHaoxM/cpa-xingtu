<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue'
import {useRouter} from 'vue-router'
import {useAgentTaskStore} from '@/stores/agentTask'
import {useUserStore} from '@/stores/user'
import {httpGet} from '@/api/adapters/httpAdapter'
import {renderMarkdown} from '@/utils/markdown'

type Source={title:string;url:string;published_at?:string|null}
type Item={analysis_id:string;role:string;region:string;question:string;status:'generating'|'completed'|'incomplete';result:{analysis:string;sources:Source[]}|null}
type View={items:Item[];has_more:boolean}
const task=useAgentTaskStore(),user=useUserStore(),router=useRouter()
const view=ref<View|null>(null),error=ref(false)
const owner=computed(()=>user.currentUser?.id||'')
let generation=0,timer:ReturnType<typeof setTimeout>|undefined,alive=true
function stop(){if(timer)clearTimeout(timer);timer=undefined}
async function read(expected:number,session:string,account:string){
  stop()
  try{
    const response=await httpGet<View>(`/api/career/market-analyses/by-session/${encodeURIComponent(session)}`)
    if(!alive||expected!==generation||task.sessionId!==session||owner.value!==account)return
    if(!response.data)throw Error('missing data')
    view.value=response.data;error.value=false
    if(view.value.items.some(item=>item.status==='generating'))timer=setTimeout(()=>void read(expected,session,account),2500)
  }catch{
    if(alive&&expected===generation&&view.value?.items.length)error.value=true
  }
}
watch(()=>[task.sessionId,owner.value,task.activeRunId,task.busy,task.runControlSnapshot?.status,task.context?.revision],
  ([session,account],previous)=>{
    generation++;stop()
    if(!session||!account){view.value=null;error.value=false;return}
    if(previous&&(previous[0]!==session||previous[1]!==account)){view.value=null;error.value=false}
    void read(generation,String(session),String(account))
  },{immediate:true})
onBeforeUnmount(()=>{alive=false;generation++;stop()})
function explore(item:Item){
  void router.push({name:'student-career-analysis',query:{view:'exploration',role:item.role,market_analysis_id:item.analysis_id}})
}
function visibleSources(sources:Source[]){
  return sources.map((source,index)=>({source,index})).filter(row=>/^https?:\/\//i.test(row.source.url||''))
}
</script>

<template>
 <section v-if="view?.items.length" class="conversation-market" aria-label="本次对话的职业分析">
  <article v-for="item in view.items" :key="item.analysis_id" class="conversation-market__item">
   <div class="conversation-market__heading"><strong>职业市场分析</strong><span>{{ item.role }} · {{ item.region }}</span></div>
   <p>{{ item.question }}</p>
   <p v-if="item.status==='generating'" role="status">正在生成分析…</p>
   <p v-else-if="item.status==='incomplete'" role="status">本次分析未完成，请在职业分析页面重试。</p>
   <template v-else-if="item.result">
    <details><summary>查看分析结果</summary>
     <div class="conversation-market__answer" v-html="renderMarkdown(item.result.analysis)"/>
     <div v-if="item.result.sources.length" class="conversation-market__sources">
      <strong>参考来源</strong>
      <a v-for="row in visibleSources(item.result.sources)" :key="`${row.index}-${row.source.url}`"
        :href="row.source.url" target="_blank" rel="noopener noreferrer">来源 {{ row.index+1 }} · {{ row.source.title }}</a>
     </div>
    </details>
    <button type="button" @click="explore(item)">在职业探索中使用这份分析</button>
   </template>
  </article>
  <p v-if="view.has_more">这里只显示最近的分析。</p>
  <p v-if="error" role="status">分析状态暂时无法更新，请稍后重新打开对话。</p>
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
