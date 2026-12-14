import { useEffect, useRef } from 'react'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Shared WCAG modal focus trap (mount-only effect so state updates or parent
 * re-renders never overwrite the trigger element or steal focus mid-interaction).
 */
export function useDialogFocusTrap(panelRef, initialFocusRef, onClose, allowEscape = true) {
  const onCloseRef = useRef(onClose)
  const allowEscapeRef = useRef(allowEscape)

  onCloseRef.current = onClose
  allowEscapeRef.current = allowEscape

  useEffect(() => {
    const previous = document.activeElement
    initialFocusRef.current?.focus()

    const onKeyDown = (event) => {
      const nativeModal = document.activeElement?.closest('dialog[open]')
      if (nativeModal && !panelRef.current?.contains(nativeModal)) return
      if (event.key === 'Escape') {
        if (!allowEscapeRef.current) return
        event.stopPropagation()
        onCloseRef.current?.()
        return
      }
      if (event.key !== 'Tab') return
      const focusables = panelRef.current?.querySelectorAll(FOCUSABLE_SELECTOR)
      if (!focusables?.length) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [panelRef, initialFocusRef])
}

/** Shared MM:SS countdown formatter for draft and active reservation expiry. */
export function formatCountdown(expiresAtIso, nowMs) {
  const diffSec = Math.max(0, Math.floor((Date.parse(expiresAtIso) - nowMs) / 1000))
  const m = String(Math.floor(diffSec / 60)).padStart(2, '0')
  const s = String(diffSec % 60).padStart(2, '0')
  return { diffSec, expired: diffSec <= 0, text: `${m}:${s}` }
}
