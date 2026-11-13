import type { InjectionKey } from 'vue'
import type { ArtifactRef } from '@/types'

export type AgentArtifactPanelController = {
  open: (artifact: ArtifactRef) => void
}

export const agentArtifactPanelKey: InjectionKey<AgentArtifactPanelController> =
  Symbol('agent-artifact-panel')
