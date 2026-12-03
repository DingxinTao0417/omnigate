/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: Record<string, unknown>) => string
      remove: (widgetId: string) => void
      reset: (widgetId: string) => void
    }
  }
}

interface TurnstileProps {
  siteKey: string
  onVerify: (token: string) => void
  onExpire?: () => void
  onError?: () => void
  className?: string
}

export function Turnstile({
  siteKey,
  onVerify,
  onExpire,
  onError,
  className,
}: TurnstileProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement | null>(null)
  const callbacksRef = useRef({ onVerify, onExpire, onError })
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    callbacksRef.current = { onVerify, onExpire, onError }
  }, [onVerify, onExpire, onError])

  useEffect(() => {
    const container = ref.current
    let disposed = false
    let rendered = false
    let failureReported = false
    let widgetId: string | undefined
    let script: HTMLScriptElement | null = null

    const reportFailure = () => {
      if (disposed || failureReported) return
      failureReported = true
      setFailed(true)
      callbacksRef.current.onError?.()
    }

    const render = () => {
      if (disposed || rendered || !container || !window.turnstile) return
      rendered = true
      try {
        widgetId = window.turnstile.render(container, {
          sitekey: siteKey,
          callback: (token: string) => {
            if (disposed || failureReported) return
            callbacksRef.current.onVerify(token)
          },
          'error-callback': reportFailure,
          'expired-callback': () => {
            if (disposed || failureReported) return
            callbacksRef.current.onExpire?.()
            if (widgetId) {
              try {
                window.turnstile?.reset(widgetId)
              } catch {
                /* empty */
              }
            }
          },
        })
      } catch {
        rendered = false
        reportFailure()
      }
    }

    const handleLoad = () => {
      if (!window.turnstile) {
        reportFailure()
        return
      }
      render()
    }

    const handleScriptError = () => {
      script?.remove()
      reportFailure()
    }

    if (window.turnstile) {
      render()
    } else {
      const scriptId = 'cf-turnstile'
      script = document.querySelector<HTMLScriptElement>(`#${scriptId}`)
      if (!script) {
        script = document.createElement('script')
        script.id = scriptId
        script.src =
          'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
        script.async = true
        script.defer = true
        document.head.appendChild(script)
      }
      script.addEventListener('load', handleLoad)
      script.addEventListener('error', handleScriptError)
    }

    return () => {
      disposed = true
      script?.removeEventListener('load', handleLoad)
      script?.removeEventListener('error', handleScriptError)
      if (widgetId) {
        try {
          window.turnstile?.remove(widgetId)
        } catch {
          /* empty */
        }
      }
    }
  }, [siteKey, loadAttempt])

  return (
    <>
      <div ref={ref} className={className} />
      {failed && (
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => {
            setFailed(false)
            setLoadAttempt((attempt) => attempt + 1)
          }}
        >
          {t('Retry')}
        </Button>
      )}
    </>
  )
}
