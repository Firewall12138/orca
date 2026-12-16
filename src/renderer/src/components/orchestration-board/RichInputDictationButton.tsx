import { Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { dispatchDictationControl } from '@/components/dictation/dictation-control-events'
import {
  registerDictationComposerTarget,
  registerDictationInputOwner
} from '@/components/dictation/dictation-insertion-target'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store/index'

type RichInputDictationButtonProps = {
  containerRef: RefObject<HTMLDivElement | null>
  textareaRef: RefObject<HTMLTextAreaElement | null>
  onInsertTranscript: (text: string) => void
}

/** Bridges Orca's native Speech-to-Text engine into Inbox Dock, floating capture, and board modals. */
export function RichInputDictationButton({
  containerRef,
  textareaRef,
  onInsertTranscript
}: RichInputDictationButtonProps): React.JSX.Element | null {
  const [holdPressed, setHoldPressed] = useState(false)
  const dictationState = useAppStore((store) => store.dictationState)
  const voiceSettings = useAppStore((store) => store.settings?.voice)
  const insertRef = useRef(onInsertTranscript)
  insertRef.current = onInsertTranscript

  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }
    const unregisterTarget = registerDictationComposerTarget(container, (transcript) => {
      insertRef.current(transcript)
      return true
    })
    const unregisterOwner = registerDictationInputOwner(container, {
      focusInput: () => textareaRef.current?.focus()
    })
    return () => {
      unregisterTarget()
      unregisterOwner()
    }
  }, [containerRef, textareaRef])

  if (isWebClientLocation()) {
    return null
  }

  const isDictating =
    holdPressed ||
    dictationState === 'starting' ||
    dictationState === 'listening' ||
    dictationState === 'stopping'
  const isHoldMode = voiceSettings?.dictationMode === 'hold'
  const voiceEnabled = voiceSettings?.enabled === true

  const handleToggle = () => {
    if (isDictating) {
      dispatchDictationControl('stop')
      return
    }
    if (!voiceEnabled) {
      toast.info('请先在 Orca「设置 -> 语音」中启用语音听写')
      return
    }
    textareaRef.current?.focus()
    dispatchDictationControl('toggle')
  }

  const handleHoldStart = () => {
    if (!isHoldMode || isDictating) {
      return
    }
    if (!voiceEnabled) {
      toast.info('请先在 Orca「设置 -> 语音」中启用语音听写')
      return
    }
    setHoldPressed(true)
    textareaRef.current?.focus()
    dispatchDictationControl('start')
  }

  const handleHoldEnd = () => {
    if (!holdPressed) {
      return
    }
    setHoldPressed(false)
    dispatchDictationControl('stop')
  }

  return (
    <Button
      type="button"
      variant={isDictating ? 'secondary' : 'ghost-muted'}
      size="xs"
      aria-label={isDictating ? '停止语音输入' : '语音转文字输入'}
      title={isDictating ? '停止语音输入' : '语音转文字输入'}
      onClick={isHoldMode ? undefined : handleToggle}
      onPointerDown={(event) => {
        if (!isHoldMode) {
          return
        }
        event.preventDefault()
        handleHoldStart()
      }}
      onPointerUp={handleHoldEnd}
      onPointerCancel={handleHoldEnd}
      onPointerLeave={(event) => {
        if (event.buttons === 1) {
          handleHoldEnd()
        }
      }}
    >
      {isDictating ? <Square className="size-3 fill-current" /> : <Mic className="size-3" />}
      {isDictating ? '停止' : '语音'}
    </Button>
  )
}
