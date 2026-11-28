<script setup lang="ts">
import { onMounted, ref } from 'vue'
import {
  readHarnessLearningExtension, setHarnessLearningExtension, type HarnessExtensionSelection,
} from '@/api/admin'
import { ApiError } from '@/api/types'

const selection = ref<HarnessExtensionSelection>()
const busy = ref(false)
const error = ref('')
const notice = ref('')

async function readCurrent() {
  const response = await readHarnessLearningExtension()
  if (!response.success || !response.data || response.data.id !== 'xingtu-learning') {
    throw new Error('未能确认扩展配置')
  }
  selection.value = response.data
}

async function reload() {
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await readCurrent()
  } catch {
    selection.value = undefined
    error.value = '未能读取扩展配置，请重试。'
  } finally {
    busy.value = false
  }
}

async function toggle() {
  const current = selection.value
  if (!current || busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const response = await setHarnessLearningExtension(!current.enabled, current.revision)
    if (!response.success || !response.data || response.data.id !== current.id) throw new Error('未确认写入')
    selection.value = response.data
    notice.value = '配置已保存，将应用于之后启动的学生任务。'
  } catch (cause) {
    error.value = cause instanceof ApiError && cause.status === 409
      ? '配置已被更新，请重新读取后再操作。'
      : '未能确认配置已保存，请重新读取后再操作。'
    selection.value = undefined
  } finally {
    busy.value = false
  }
}

onMounted(reload)
</script>

<template>
  <section class="managed-extension">
    <h1>工作台扩展</h1>
    <p>管理已批准的扩展。配置只应用于之后启动的学生任务，不会重跑或更改既有任务。</p>
    <el-card v-loading="busy">
      <h2>学习资源扩展</h2>
      <p>提供公开课程目录 MCP 工具和学习资源核实 Skill。不包含报名、资料写入或命令执行。</p>
      <template v-if="selection">
        <p>配置状态：<strong>{{ selection.enabled ? '已启用' : '已停用' }}</strong> · 版本 {{ selection.revision }}</p>
        <el-button type="primary" :disabled="busy" @click="toggle">
          {{ selection.enabled ? '停用扩展' : '启用扩展' }}
        </el-button>
      </template>
      <el-button :disabled="busy" @click="reload">重新读取</el-button>
      <p v-if="notice" role="status">{{ notice }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </el-card>
  </section>
</template>

<style scoped>
.managed-extension { max-width: 780px; padding: 24px; }
.managed-extension h1, .managed-extension h2 { margin: 0 0 12px; }
.managed-extension > p { color: var(--el-text-color-secondary); margin: 0 0 20px; }
.managed-extension [role="alert"] { color: var(--el-color-danger); }
</style>
