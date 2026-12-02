import { DampedSpring } from './damped-spring'

// Damped spring virtual cursor (matched to Orca's SwiftUI spring physics), target highlight box,
// subtle edge glow, and one-click Take Over chip. Always hidden before clicks/screenshots.
type RectBounds = { x: number; y: number; width: number; height: number }

type OverlayController = {
  move: (x: number, y: number, label?: string, bounds?: RectBounds | null) => void
  pulse: (x: number, y: number) => void
  hideForToolUse: () => void
  restoreAfterToolUse: () => void
  setVisible: (visible: boolean) => void
  destroy: () => void
}

declare global {
  var __orcaOverlay: OverlayController | undefined
}

;(() => {
  const g = globalThis
  if (g.__orcaOverlay) {
    return
  }

  const springX = new DampedSpring(-80, 0.19, 0.9)
  const springY = new DampedSpring(-80, 0.19, 0.9)
  const springScale = new DampedSpring(1, 0.12, 0.86)

  let root: HTMLDivElement | null = null
  let cursorEl: HTMLDivElement | null = null
  let ringEl: HTMLDivElement | null = null
  let highlightEl: HTMLDivElement | null = null
  let chipEl: HTMLDivElement | null = null
  let enabled = false
  let rafId = 0
  let lastFrameTs = 0

  function tickFrame(ts: number): void {
    rafId = 0
    if (!enabled || !cursorEl) {
      return
    }
    const dt = lastFrameTs > 0 ? Math.min(0.032, Math.max(0.004, (ts - lastFrameTs) / 1000)) : 0.016
    lastFrameTs = ts
    springX.tick(dt)
    springY.tick(dt)
    springScale.tick(dt)
    const lean = Math.max(-14, Math.min(14, springX.velocity * 0.012))
    cursorEl.style.transform = `translate3d(${springX.value.toFixed(1)}px, ${springY.value.toFixed(1)}px, 0) rotate(${lean.toFixed(1)}deg) scale(${springScale.value.toFixed(3)})`
    if (!springX.settled() || !springY.settled() || !springScale.settled()) {
      rafId = requestAnimationFrame(tickFrame)
    } else {
      lastFrameTs = 0
    }
  }

  function scheduleAnimation(): void {
    if (!rafId) {
      lastFrameTs = 0
      rafId = requestAnimationFrame(tickFrame)
    }
  }

  function ensureMounted(): void {
    if (root && root.isConnected) {
      return
    }
    root = document.createElement('div')
    root.id = 'orca-bridge-overlay-root'
    root.setAttribute('aria-hidden', 'true')
    root.style.cssText =
      'position:fixed;inset:0;z-index:2147483646;pointer-events:none;overflow:hidden;'
    const shadow = root.attachShadow({ mode: 'closed' })
    const lang = (navigator.language || 'en').toLowerCase()
    const isHant = lang.startsWith('zh-tw') || lang.startsWith('zh-hk')
    const defaultLabel = isHant
      ? 'Orca 運作中'
      : lang.startsWith('zh') || lang.startsWith('ja')
        ? 'Orca 操作中'
        : lang.startsWith('ko')
          ? 'Orca 작업 중'
          : 'Orca active'
    const takeOverLabel =
      isHant || lang.startsWith('zh')
        ? '接管控制'
        : lang.startsWith('ja')
          ? '操作を引き継ぐ'
          : lang.startsWith('ko')
            ? '제어 가져오기'
            : 'Take over'
    shadow.innerHTML = `
      <style>
        .edge-glow {
          position: fixed;
          inset: 0;
          pointer-events: none;
          box-shadow: inset 0 0 0 2px rgba(59, 130, 246, 0.35), inset 0 0 24px rgba(59, 130, 246, 0.14);
          animation: orcaGlow 2.4s ease-in-out infinite;
        }
        @keyframes orcaGlow {
          0%, 100% { opacity: 0.55; }
          50% { opacity: 1; }
        }
        .highlight {
          position: fixed;
          top: 0;
          left: 0;
          border-radius: 6px;
          border: 1.5px solid rgba(59, 130, 246, 0.85);
          background: rgba(59, 130, 246, 0.1);
          box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.15);
          opacity: 0;
          transition: opacity 150ms ease, transform 160ms ease, width 160ms ease, height 160ms ease;
          pointer-events: none;
        }
        .cursor {
          position: fixed;
          top: 0;
          left: 0;
          width: 24px;
          height: 24px;
          transform-origin: 4px 3px;
          pointer-events: none;
          filter: drop-shadow(0 2px 8px rgba(37, 99, 235, 0.55));
        }
        .ring {
          position: fixed;
          top: 0;
          left: 0;
          width: 30px;
          height: 30px;
          margin: -15px 0 0 -15px;
          border-radius: 999px;
          border: 2px solid #2563eb;
          opacity: 0;
          transform: translate3d(-100px, -100px, 0) scale(0.45);
          pointer-events: none;
        }
        .chip {
          position: fixed;
          top: 12px;
          right: 12px;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 6px 10px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.12);
          color: #f8fafc;
          font: 500 12px/1 -apple-system, BlinkMacSystemFont, sans-serif;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
          backdrop-filter: blur(8px);
          pointer-events: auto;
        }
        .dot {
          width: 7px;
          height: 7px;
          border-radius: 999px;
          background: #3b82f6;
          box-shadow: 0 0 8px #3b82f6;
        }
        .stop {
          border: 0;
          border-radius: 999px;
          padding: 4px 9px;
          background: rgba(239, 68, 68, 0.22);
          color: #fecaca;
          font: 600 11px/1 -apple-system, BlinkMacSystemFont, sans-serif;
          cursor: pointer;
        }
        .stop:hover {
          background: rgba(239, 68, 68, 0.42);
        }
      </style>
      <div class="edge-glow"></div>
      <div class="highlight"></div>
      <div class="ring"></div>
      <div class="cursor">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none">
          <path d="M4 3L19 12L12.5 13.8L10 20L4 3Z" fill="#2563eb" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>
        </svg>
      </div>
      <div class="chip">
        <span class="dot"></span>
        <span class="label">${defaultLabel}</span>
        <button class="stop" type="button">${takeOverLabel}</button>
      </div>
    `
    cursorEl = shadow.querySelector('.cursor')
    ringEl = shadow.querySelector('.ring')
    highlightEl = shadow.querySelector('.highlight')
    chipEl = shadow.querySelector('.chip')
    const stopBtn = shadow.querySelector('.stop')
    stopBtn?.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'orca_user_interrupt' }).catch(() => {})
      controller.destroy()
    })
    document.documentElement.appendChild(root)
  }

  const controller: OverlayController = {
    move(x, y, label, bounds) {
      enabled = true
      ensureMounted()
      if (root) {
        root.style.display = 'block'
      }
      if (springX.value < -40 && springY.value < -40) {
        springX.value = x
        springY.value = y
      }
      springX.target = x
      springY.target = y
      scheduleAnimation()
      if (highlightEl) {
        if (bounds && bounds.width > 0 && bounds.height > 0) {
          highlightEl.style.opacity = '1'
          highlightEl.style.transform = `translate3d(${Math.round(bounds.x)}px, ${Math.round(bounds.y)}px, 0)`
          highlightEl.style.width = `${Math.round(bounds.width)}px`
          highlightEl.style.height = `${Math.round(bounds.height)}px`
        } else {
          highlightEl.style.opacity = '0'
        }
      }
      if (label && chipEl) {
        const labelNode = chipEl.querySelector('.label')
        if (labelNode) {
          labelNode.textContent = label
        }
      }
    },
    pulse(x, y) {
      if (!enabled || !ringEl) {
        return
      }
      springScale.value = 0.84
      springScale.target = 1
      scheduleAnimation()
      ringEl.style.transition = 'none'
      ringEl.style.opacity = '0.95'
      ringEl.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(0.45)`
      requestAnimationFrame(() => {
        if (!ringEl) {
          return
        }
        ringEl.style.transition = 'transform 280ms ease-out, opacity 280ms ease-out'
        ringEl.style.opacity = '0'
        ringEl.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(1.55)`
      })
    },
    hideForToolUse() {
      if (root) {
        root.style.display = 'none'
      }
    },
    restoreAfterToolUse() {
      if (root && enabled) {
        root.style.display = 'block'
      }
    },
    setVisible(visible) {
      enabled = visible
      if (!visible && root) {
        root.style.display = 'none'
      } else if (visible) {
        ensureMounted()
        if (root) {
          root.style.display = 'block'
        }
      }
    },
    destroy() {
      enabled = false
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      root?.remove()
      root = null
      cursorEl = null
      ringEl = null
      highlightEl = null
      chipEl = null
    }
  }

  g.__orcaOverlay = controller
})()
