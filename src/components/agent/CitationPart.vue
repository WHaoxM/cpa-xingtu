<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import type { Citation } from '@/types'

const props = defineProps<{
  citation: Citation
}>()

const relevanceLabel = computed(() => {
  if (props.citation.relevance == null) return null
  const pct = Math.round(props.citation.relevance * 100)
  return `${pct}% 相关`
})

const locationLabel = computed(() => {
  const parts: string[] = []
  if (props.citation.section) parts.push(props.citation.section)
  if (props.citation.page != null) parts.push(`第 ${props.citation.page} 页`)
  return parts.length ? parts.join(' · ') : null
})

const quoteLength = computed(() => Array.from(props.citation.quote || '').length)
</script>

<template>
  <article class="citation">
    <div class="citation__head">
      <Icon icon="lucide:align-left" :width="13" aria-hidden="true" />
      <span class="citation__source">{{ citation.source }}</span>
      <span class="citation__length">{{ quoteLength.toLocaleString('zh-CN') }} 字</span>
    </div>
    <blockquote class="citation__quote">{{ citation.quote }}</blockquote>
    <div class="citation__meta">
      <span v-if="locationLabel" class="citation__location">{{ locationLabel }}</span>
      <span v-if="relevanceLabel" class="citation__relevance">{{ relevanceLabel }}</span>
      <a
        v-if="citation.url"
        :href="citation.url"
        target="_blank"
        rel="noopener"
        class="citation__link"
      ><Icon icon="lucide:arrow-up-right" :width="10" aria-hidden="true" />查看来源</a>
    </div>
  </article>
</template>

<style scoped>
.citation {
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--color-border, #e7e3dc);
  border-radius: 12px;
  background: var(--color-surface, #fff);
  box-shadow: 0 1px 2px rgb(0 0 0 / 4%);
  color: var(--color-text, #34312c);
}

.citation__head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-border, #e7e3dc);
  color: var(--color-text-muted, #89837b);
  font-size: 12px;
}

.citation__source {
  color: var(--color-text, #34312c);
  font-weight: 600;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.citation__length {
  flex: none;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.citation__relevance {
  flex: none;
  border-radius: 6px;
  background: var(--chat-rail-bg, #f5f4f1);
  padding: 3px 7px;
  font-size: 11px;
  color: var(--color-text-muted, #776e62);
}

.citation__quote {
  margin: 0;
  padding: 10px 12px 8px;
  border: 0;
  color: var(--color-text-secondary, #665f55);
  font-size: 12.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.citation__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 12px 10px;
  font-size: 11px;
  color: var(--color-text-muted, #89837b);
}

.citation__location {
  border-radius: 999px;
  background: var(--chat-rail-bg, #f5f4f1);
  padding: 3px 7px;
}

.citation__link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: auto;
  color: var(--color-primary, #8d4f3d);
  font-weight: 550;
  text-decoration: none;
}

.citation__link:hover { text-decoration: underline; }
.citation__link:focus-visible { border-radius: 3px; outline: 2px solid var(--color-primary, #8d4f3d); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .citation__link { transition: none; } }
</style>
