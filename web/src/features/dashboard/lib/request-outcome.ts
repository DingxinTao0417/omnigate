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
import type { PerfLiveOutcome } from '@/features/performance-metrics/types'

export type RequestOutcome = PerfLiveOutcome

/** Map backend reason codes to user-facing labels. */
export function requestReasonLabel(
  t: (key: string) => string,
  reason: string | undefined
): string | null {
  if (!reason) return null
  const labels: Record<string, string> = {
    done: t('Completed'),
    eof: t('Stream ended'),
    timeout: t('Stream timeout'),
    client_gone: t('Client disconnected'),
    scanner_error: t('Stream read error'),
    panic: t('Internal stream error'),
    ping_fail: t('Keepalive failed'),
    handler_stop: t('Handler stopped'),
    http_error: t('HTTP error'),
    error: t('Request error'),
  }
  if (labels[reason]) return labels[reason]
  if (reason.startsWith('http_')) return t('HTTP error')
  // Upstream error_code strings stay readable as-is.
  return reason
}

export function requestOutcomeLabel(
  t: (key: string) => string,
  outcome: RequestOutcome
): string {
  switch (outcome) {
    case 'success':
      return t('Success')
    case 'partial':
      return t('Incomplete')
    case 'failed':
      return t('Failed')
  }
}

/** One-line fix for a failed or incomplete call. Null when nothing useful can be said. */
export function requestFailureHint(
  t: (key: string) => string,
  input: { outcome?: string; reason?: string; message?: string }
): string | null {
  if (input.outcome === 'success') return null
  const text = `${input.reason || ''} ${input.message || ''}`.toLowerCase()
  if (!text.trim()) return null

  if (/rate limit|限流|429|too many requests/.test(text)) {
    return t(
      'The upstream is rate limiting this model. Wait a moment and retry, or switch models.'
    )
  }
  if (
    /model_not_found|model not found|无可用渠道|no available channel|模型不存在|unknown model/.test(
      text
    )
  ) {
    return t(
      'This model name is not enabled for your key. Copy a name from the model square instead of typing one from a tutorial.'
    )
  }
  if (/quota|额度不足|insufficient/.test(text)) {
    return t('The balance is used up. Top up in the wallet before retrying.')
  }
  if (/401|unauthorized|invalid token|无效的令牌/.test(text)) {
    return t(
      'The API key was rejected. Copy the key again and check the Authorization header.'
    )
  }
  if (/\/v1\/v1/.test(text) || /\b404\b/.test(text)) {
    return t(
      'The Base URL likely has an extra or missing /v1. OpenAI-compatible clients use /v1; Claude Code does not.'
    )
  }
  if (/unexpected eof|client_gone|client disconnected/.test(text)) {
    return t(
      'The client disconnected before the reply finished. This is not a billing error.'
    )
  }
  if (/502|503|504|bad gateway|bad response|upstream/.test(text)) {
    return t(
      'The upstream channel failed. Retry once. If it keeps failing, switch models.'
    )
  }
  if (/invalid request/.test(text)) {
    return t(
      'The request body does not match this endpoint. Check the model name and whether the client should use /v1.'
    )
  }
  if (input.outcome === 'failed') {
    return t('Compare the model name with the model square, then retry.')
  }
  return null
}

export function requestOutcomeDotClass(outcome: RequestOutcome): string {
  switch (outcome) {
    case 'success':
      return 'bg-emerald-500'
    case 'partial':
      return 'bg-amber-500'
    case 'failed':
      return 'bg-red-500'
  }
}
