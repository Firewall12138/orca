import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type { SessionConfigOption } from '../generated/acp-protocol.generated'
import { acpChatModel, type AcpOptionWrite } from './acp-option-write-resolution'

type SelectOption = Extract<SessionConfigOption, { type: 'select' }>

/** Whether the agent already reports the exact value `write` would set, making the RPC redundant. */
export function acpWriteAlreadySatisfied(
  state: {
    readonly dialect: AcpDialect
    readonly appliedInput: ReadonlyMap<string, string>
    idSelect: (id: string | undefined) => SelectOption | null
    currentRawModelId: () => string | undefined
  },
  key: string,
  value: string,
  write: AcpOptionWrite
): boolean {
  const { dialect, appliedInput } = state
  if (write.method === 'model') {
    return key !== 'model' && state.currentRawModelId() === write.modelId
  }
  if (write.method !== 'config') {
    return false
  }
  const opt = state.idSelect(write.configId)
  if (
    !opt ||
    opt.currentValue !== write.value ||
    dialect.invalidOptionValue?.(key, opt.currentValue)
  ) {
    return false
  }
  // Switching from a split `model#variant` back to plain `model` must still write to reset variant.
  const prev = key === 'model' ? appliedInput.get('model') : undefined
  if (
    prev &&
    prev !== value &&
    dialect.chatModelSplitsVariant &&
    acpChatModel(dialect, prev, opt) !== prev
  ) {
    return false
  }
  return true
}
