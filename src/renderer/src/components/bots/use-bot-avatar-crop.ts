import { useEffect, useRef, useState } from 'react'
import {
  BotAvatarIntakeFailure,
  prepareAvatarCropSource,
  type BotAvatarIntakeError,
  type PreparedAvatarCropSource
} from './bot-avatar-intake'

export type BotAvatarCropFeedback =
  | { kind: 'saved' }
  | { kind: 'error'; error: BotAvatarIntakeError }
  | null

const FEEDBACK_MS = 8_000

export function useBotAvatarCrop({
  onDismissIntake,
  onCropOpenChange
}: {
  onDismissIntake: () => void
  onCropOpenChange?: (open: boolean) => void
}): {
  source: PreparedAvatarCropSource | null
  feedback: BotAvatarCropFeedback
  clearFeedback: () => void
  markSaved: () => void
  openFromBlob: (blob: Blob, onPrepared?: () => void) => void
  openFromSrc: (src: string | null | undefined, onPrepared?: () => void) => void
  cancel: () => void
  rememberSource: (prepared: PreparedAvatarCropSource | null) => void
} {
  const [source, setSource] = useState<PreparedAvatarCropSource | null>(null)
  const [feedback, setFeedback] = useState<BotAvatarCropFeedback>(null)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const run = useRef(0)
  const lastSourceRef = useRef<PreparedAvatarCropSource | null>(null)

  const setFeedbackWithTimeout = (next: BotAvatarCropFeedback): void => {
    if (feedbackTimer.current) {
      clearTimeout(feedbackTimer.current)
      feedbackTimer.current = null
    }
    setFeedback(next)
    if (next) {
      feedbackTimer.current = setTimeout(() => setFeedback(null), FEEDBACK_MS)
    }
  }

  useEffect(() => {
    onCropOpenChange?.(source !== null)
  }, [source, onCropOpenChange])

  useEffect(
    () => () => {
      onCropOpenChange?.(false)
      if (feedbackTimer.current) {
        clearTimeout(feedbackTimer.current)
      }
    },
    [onCropOpenChange]
  )

  const openFromBlob = (blob: Blob, onPrepared?: () => void): void => {
    run.current += 1
    const id = run.current
    setFeedbackWithTimeout(null)
    onDismissIntake()
    void prepareAvatarCropSource(blob).then(
      (prepared) => {
        if (run.current !== id) {
          return
        }
        onPrepared?.()
        setSource(prepared)
      },
      (error: unknown) => {
        if (run.current !== id) {
          return
        }
        if (error instanceof BotAvatarIntakeFailure) {
          setFeedbackWithTimeout({ kind: 'error', error: error.error })
        }
      }
    )
  }

  const openFromSrc = (src: string | null | undefined, onPrepared?: () => void): void => {
    if (lastSourceRef.current) {
      onPrepared?.()
      setSource(lastSourceRef.current)
      return
    }
    if (!src) {
      return
    }
    void fetch(src)
      .then((res) => res.blob())
      .then((blob) => openFromBlob(blob, onPrepared))
      .catch(() => {
        setFeedbackWithTimeout({ kind: 'error', error: 'type' })
      })
  }

  return {
    source,
    feedback,
    clearFeedback: () => setFeedbackWithTimeout(null),
    markSaved: () => setFeedbackWithTimeout({ kind: 'saved' }),
    openFromBlob,
    openFromSrc,
    cancel: () => setSource(null),
    rememberSource: (prepared) => {
      lastSourceRef.current = prepared
    }
  }
}
