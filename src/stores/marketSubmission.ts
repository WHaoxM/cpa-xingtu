/** Tab-scoped, owner-bound drafts for market submissions whose outcome is unknown. */
export type PendingMarketSubmission = {
  ownerId:string; key:string; role:string; region:string; question:string; context:string
}

const storageKey='cpa.marketSubmission.pending.v1'
let loaded=false
let drafts:PendingMarketSubmission[]=[]
let storageAvailable=true

function valid(value:unknown):value is PendingMarketSubmission {
  if(!value||typeof value!=='object')return false
  const row=value as Record<string,unknown>
  return typeof row.ownerId==='string'&&!!row.ownerId
    &&typeof row.key==='string'&&/^[A-Za-z0-9_.:-]{8,128}$/.test(row.key)
    &&typeof row.role==='string'&&!!row.role&&typeof row.region==='string'&&!!row.region
    &&typeof row.question==='string'&&!!row.question&&typeof row.context==='string'
}

function load():void {
  if(loaded)return
  loaded=true
  try{
    const value=JSON.parse(window.sessionStorage.getItem(storageKey)||'[]')
    if(!Array.isArray(value)||value.some((row:unknown)=>!valid(row))){storageAvailable=false;return}
    drafts=value
  }catch{storageAvailable=false /* Keep unrecognized or unavailable storage untouched. */}
}

function persist():boolean {
  if(!storageAvailable)return false
  try{
    if(drafts.length)window.sessionStorage.setItem(storageKey,JSON.stringify(drafts))
    else window.sessionStorage.removeItem(storageKey)
    return true
  }catch{storageAvailable=false;return false}
}

export function marketSubmissionStorageAvailable():boolean {load();return storageAvailable}

export function findPendingMarketSubmission(ownerId:string,role:string,region:string):PendingMarketSubmission|null {
  load()
  return drafts.find(row=>row.ownerId===ownerId&&row.role===role&&row.region===region)||null
}

export function rememberMarketSubmission(attempt:PendingMarketSubmission):boolean {
  load()
  const index=drafts.findIndex(row=>row.ownerId===attempt.ownerId&&row.key===attempt.key)
  if(index<0)drafts.push(attempt)
  else drafts[index]=attempt
  return persist()
}

export function forgetMarketSubmission(attempt:PendingMarketSubmission):void {
  load()
  drafts=drafts.filter(row=>row.ownerId!==attempt.ownerId||row.key!==attempt.key)
  persist()
}
