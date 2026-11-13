import {getApiMode} from '@/api/config'
/** The durable task companion is on for HTTP; an operator may explicitly opt out. */
export const taskCompanionEnabled = getApiMode()==='http' && import.meta.env.VITE_TASK_COMPANION!=='false'
/** Unified conversation is the normal HTTP flow; explicit false preserves a staged rollback. */
export const unifiedConversationEnabled = taskCompanionEnabled && import.meta.env.VITE_UNIFIED_CONVERSATION!=='false'
