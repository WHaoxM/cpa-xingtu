<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue'
import {Icon} from '@iconify/vue'
import {httpGet, httpSend} from '@/api/adapters/httpAdapter'
import {ApiError} from '@/api/types'
import {renderMarkdown} from '@/utils/markdown'
import {useUserStore} from '@/stores/user'
import {findPendingMarketSubmission,rememberMarketSubmission,forgetMarketSubmission,marketSubmissionStorageAvailable,type PendingMarketSubmission} from '@/stores/marketSubmission'

type Source = {title:string;url:string|null;published_at?:string|null;retrieved_at?:string|null}
type Item = {analysis_id:string;question:string;context?:string;status:string;result:{analysis:string;sources:Source[]}|null}
type View = {latest:Item|null;latest_result:Item|null;submitted_analysis_id?:string|null}
const props=defineProps<{role:string;region:string}>()
const emit=defineEmits<{explore:[analysisId:string]}>()
const user=useUserStore()
const question=ref(''),context=ref(''),view=ref<View|null>(null),sending=ref(false),error=ref('')
const draftPersisted=ref(true)
const active=computed(()=>view.value?.latest?.status==='generating')
const unfinished=computed(()=>!!view.value?.latest&&!active.value&&view.value.latest.status!=='completed')
let generation=0,timer:ReturnType<typeof setTimeout>|undefined,alive=true,hydrateInputs=true
const pending=ref<PendingMarketSubmission|null>(null)
function stop(){if(timer)clearTimeout(timer);timer=undefined}
async function read(expected=generation){
  if(sending.value&&pending.value)return
  stop()
  const attempt=pending.value
  const ownerId=user.currentUser?.id
  try{
    const response=await httpGet<View>('/api/career/market-analyses',{role:props.role,region:props.region,request_key:attempt?.key})
    if(!alive||expected!==generation||ownerId!==user.currentUser?.id)return
    view.value=response.data||null
    if(attempt&&pending.value?.key===attempt.key){
      if(response.data?.submitted_analysis_id){forgetMarketSubmission(attempt);pending.value=null;question.value='';error.value=''}
      else error.value='暂未找到上次提交；可使用原内容重试，或稍后再次确认。'
    }
    if(hydrateInputs){if(!attempt)context.value=view.value?.latest?.context||'';hydrateInputs=false}
    if(active.value)timer=setTimeout(()=>void read(expected),2500)
  }catch{if(alive&&expected===generation&&ownerId===user.currentUser?.id)error.value='暂时无法读取分析，请稍后再试。'}
}
async function submit(){
  const text=question.value.trim();if(!text||sending.value||(active.value&&!pending.value))return
  const expected=generation;sending.value=true;error.value=''
  if(new TextEncoder().encode(context.value.trim()).length>65535){
    error.value='补充资料暂时无法完整保存，请精简后再试。';sending.value=false;return
  }
  if(pending.value&&(pending.value.role!==props.role||pending.value.region!==props.region||pending.value.question!==text||pending.value.context!==context.value.trim())){
    error.value='上次请求尚未确认，请先重新读取。';sending.value=false;return
  }
  const ownerId=user.currentUser?.id
  if(!ownerId){error.value='登录状态尚未确认，请重新登录后提交。';sending.value=false;return}
  if(!pending.value){
    pending.value={ownerId,key:crypto.randomUUID(),role:props.role,region:props.region,question:text,context:context.value.trim()}
    draftPersisted.value=rememberMarketSubmission(pending.value)
  }
  hydrateInputs=false
  const attempt=pending.value
  try{
    const response=await httpSend<View>('POST','/api/career/market-analyses',
      {role:attempt.role,region:attempt.region,question:attempt.question,context:attempt.context},undefined,{'Idempotency-Key':attempt.key})
    if(!alive||expected!==generation||attempt.ownerId!==user.currentUser?.id)return
    view.value=response.data||null
    if(!response.data?.submitted_analysis_id){error.value='提交结果尚未确认，请重新读取。';return}
    forgetMarketSubmission(attempt);pending.value=null;question.value=''
    if(active.value)timer=setTimeout(()=>void read(expected),2500)
  }catch(err){if(alive&&expected===generation&&attempt.ownerId===user.currentUser?.id){
    if(err instanceof ApiError&&err.kind==='http'&&err.status===400){forgetMarketSubmission(attempt);pending.value=null;error.value=err.message}
    else error.value='分析请求尚未确认，请先确认上次提交或使用原内容重试。'
  }}
  finally{if(alive&&expected===generation)sending.value=false}
}
watch(()=>[user.currentUser?.id,props.role,props.region],()=>{
  generation++;stop();view.value=null;error.value='';sending.value=false;hydrateInputs=true;draftPersisted.value=true
  const ownerId=user.currentUser?.id
  pending.value=ownerId?findPendingMarketSubmission(ownerId,props.role,props.region):null
  draftPersisted.value=marketSubmissionStorageAvailable()
  question.value=pending.value?.question||'';context.value=pending.value?.context||''
  if(ownerId)void read()
}, {immediate:true})
watch(()=>view.value?.latest,latest=>{
  if(latest&&unfinished.value&&!question.value.trim())question.value=latest.question
})
onBeforeUnmount(()=>{alive=false;generation++;stop()})
</script>

<template>
  <section class="market-analysis" aria-label="职业市场分析">
    <div class="market-heading"><Icon icon="lucide:sparkles" :width="15"/><h2>职业市场分析</h2></div>
    <p class="market-context">{{ role }} · {{ region }}</p>
    <article v-if="view?.latest_result?.result" class="market-result">
      <p class="market-question">{{ view.latest_result.question }}</p>
      <div class="market-answer" v-html="renderMarkdown(view.latest_result.result.analysis)"/>
      <div v-if="view.latest_result.result.sources.length" class="market-sources">
        <h3>参考来源</h3>
        <div v-for="(source, index) in view.latest_result.result.sources" :key="`${index}-${source.url}`">
          <a v-if="source.url && /^https?:\/\//i.test(source.url)" :href="source.url" target="_blank" rel="noopener noreferrer">来源 {{ index + 1 }} · {{ source.title }}<span v-if="source.published_at"> · {{ source.published_at.slice(0,10) }}</span></a>
          <span v-else>来源 {{ index + 1 }} · {{ source.title }}</span>
        </div>
      </div>
      <button type="button" class="market-explore" @click="emit('explore',view.latest_result.analysis_id)">在职业探索中使用这份分析</button>
    </article>
    <p v-if="active" role="status" class="market-status">正在生成分析…</p>
    <p v-else-if="unfinished" role="status" class="market-status">本次分析未完成，请稍后重试。</p>
    <p v-if="pending" class="market-status">{{ draftPersisted?'待确认内容暂存在此浏览器标签页，确认后清除。':'浏览器无法暂存待确认内容，请留在本页确认。' }}</p>
    <form @submit.prevent="submit">
      <label for="market-question">你想了解什么？</label>
      <textarea id="market-question" v-model="question" :disabled="!!pending" maxlength="2000" rows="3" placeholder="例如：这个方向的工作机会和发展趋势如何？"/>
      <label for="market-context">补充资料（可选）</label>
      <textarea id="market-context" v-model="context" :disabled="!!pending" rows="3" placeholder="粘贴你希望一起分析的岗位信息、资讯或观点"/>
      <button type="submit" :disabled="sending||(!pending&&active)||!question.trim()">{{ pending?'用原内容重试':view?.latest_result?'再次生成':'生成分析' }} <Icon icon="lucide:arrow-right" :width="15"/></button>
    </form>
    <p v-if="error" role="alert" class="market-status">{{ error }} <button type="button" class="market-retry" :disabled="sending" @click="read()">{{ pending?'确认上次提交':'重新读取' }}</button></p>
  </section>
</template>

<style scoped>
.market-analysis{padding:20px 0;border-top:1px solid #ded4c6;color:var(--text-100);font-size:14px;line-height:1.7}.market-heading{display:flex;align-items:center;gap:8px;color:var(--primary-100)}.market-heading h2{font-size:16px;margin:0;font-weight:600}.market-context{color:var(--text-300);margin:6px 0 14px}.market-result{padding:14px 0}.market-question{font-weight:600;margin:0 0 12px}.market-answer{white-space:pre-wrap;overflow-wrap:anywhere}.market-sources{border-top:1px solid #ded4c6;margin-top:18px;padding-top:12px}.market-sources h3{font-size:13px;margin:0 0 8px}.market-sources a{display:block;color:var(--primary-100);overflow-wrap:anywhere;margin:6px 0}.market-sources span,.market-status{font-size:12px;color:var(--text-300)}form{display:grid;gap:8px}label{font-size:13px}textarea{box-sizing:border-box;width:100%;font:inherit;padding:10px;background:#faf8f1;border:1px solid #d4c5b2;border-radius:4px;resize:vertical;color:inherit}form button{justify-self:start;display:flex;gap:8px;align-items:center;border:0;border-radius:4px;background:var(--primary-100);color:white;padding:9px 14px;font:inherit;cursor:pointer}button:disabled{opacity:.5;cursor:not-allowed}.market-retry{background:none;border:0;color:var(--primary-100);cursor:pointer}
.market-explore{display:block;margin-top:16px;border:0;background:none;padding:0;color:var(--primary-100);font:inherit;text-align:left;cursor:pointer}
</style>
