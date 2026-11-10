import { createPinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
import { conversationTerminalSync } from './conversationTerminalSync'

const pinia = createPinia()
pinia.use(piniaPluginPersistedstate)
pinia.use(conversationTerminalSync)

export default pinia
