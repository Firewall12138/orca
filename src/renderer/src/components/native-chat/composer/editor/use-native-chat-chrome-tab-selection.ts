import type { RefObject } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { formatChromeTabReference } from '../controls/NativeChatChromeTabButton'
import type { ChromeBridgeTabInfo } from '../../../../../../shared/browser/chrome-bridge/chrome-bridge-types'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import type { NativeChatComposerFieldProps } from '../../native-chat-composer-field-props'

export function useNativeChatChromeTabSelection({
  textareaRef,
  editorDraftRef,
  onDraftChange
}: {
  textareaRef: RefObject<NativeChatComposerInput | null>
  editorDraftRef: RefObject<string | null>
  onDraftChange: NativeChatComposerFieldProps['onDraftChange']
}) {
  return useLatestHandler((tab: ChromeBridgeTabInfo) => {
    const input = textareaRef.current
    if (!input) {
      return
    }
    const snippet = `${formatChromeTabReference(tab)} `
    const current = input.value
    const sep = current.length > 0 && !/\s$/.test(current) ? '\n' : ''
    const nextValue = `${current}${sep}${snippet}`
    input.value = nextValue
    input.setSelectionRange?.(nextValue.length, nextValue.length)
    editorDraftRef.current = nextValue
    onDraftChange(nextValue, input)
    input.focus()
  })
}
