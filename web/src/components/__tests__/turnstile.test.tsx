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
import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'

import { Window } from 'happy-dom'

const domWindow = new Window()
const domGlobals = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'CustomEvent',
  'MutationObserver',
  'getComputedStyle',
] as const

for (const key of domGlobals) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: domWindow[key],
  })
}

const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const i18next = (await import('i18next')).default
const { initReactI18next } = await import('react-i18next')
await i18next.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: { Retry: 'Retry' } } },
})
const { Turnstile } = await import('../turnstile')
const reactTestGlobals = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
reactTestGlobals.IS_REACT_ACT_ENVIRONMENT = true

type RenderOptions = {
  callback: (token: string) => void
  'error-callback': () => void
  'expired-callback': () => void
}

type RenderedTurnstile = {
  container: HTMLDivElement
  root: ReturnType<typeof createRoot>
}

const cleanups: Array<() => Promise<void>> = []

async function renderTurnstile(
  props: React.ComponentProps<typeof Turnstile>
): Promise<RenderedTurnstile> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const rendered = { container, root }
  cleanups.push(async () => {
    await act(async () => root.unmount())
    container.remove()
  })
  await act(async () => root.render(<Turnstile {...props} />))
  return rendered
}

function installTurnstileApi() {
  const renderCalls: Array<{ element: HTMLElement; options: RenderOptions }> =
    []
  const removed: string[] = []
  const reset: string[] = []
  window.turnstile = {
    render: (element, options) => {
      renderCalls.push({
        element,
        options: options as RenderOptions,
      })
      return `widget-${renderCalls.length}`
    },
    remove: (widgetId) => removed.push(widgetId),
    reset: (widgetId) => reset.push(widgetId),
  }
  return { renderCalls, removed, reset }
}

function retryButton(): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === 'Retry'
  )
  assert.ok(button)
  return button
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
  document.querySelector('#cf-turnstile')?.remove()
  delete window.turnstile
})

describe('Turnstile lifecycle', () => {
  test('renders when an existing script loads later and removes its widget on cleanup', async () => {
    const existingScript = document.createElement('script')
    existingScript.id = 'cf-turnstile'
    document.head.append(existingScript)
    const verified: string[] = []
    await renderTurnstile({
      siteKey: 'site-key',
      onVerify: (token) => verified.push(token),
    })

    assert.equal(document.querySelectorAll('#cf-turnstile').length, 1)
    const api = installTurnstileApi()
    assert.equal(api.renderCalls.length, 0)

    await act(async () => {
      existingScript.dispatchEvent(new Event('load'))
    })

    assert.equal(api.renderCalls.length, 1)
    api.renderCalls[0].options.callback('verified-token')
    assert.deepEqual(verified, ['verified-token'])

    await act(async () => {
      cleanups.pop()?.()
    })

    assert.deepEqual(api.removed, ['widget-1'])
    api.renderCalls[0].options.callback('stale-token')
    assert.deepEqual(verified, ['verified-token'])
  })

  test('reports a script failure once and retries only after the user clicks retry', async () => {
    const errors: string[] = []
    await renderTurnstile({
      siteKey: 'site-key',
      onVerify: () => undefined,
      onError: () => errors.push('script error'),
    })
    const failedScript = document.querySelector('#cf-turnstile')
    assert.ok(failedScript)

    await act(async () => {
      failedScript.dispatchEvent(new Event('error'))
    })

    assert.deepEqual(errors, ['script error'])
    assert.ok(retryButton())
    assert.equal(document.querySelectorAll('#cf-turnstile').length, 0)

    await act(async () => retryButton().click())

    const retryScript = document.querySelector('#cf-turnstile')
    assert.ok(retryScript)
    assert.notEqual(retryScript, failedScript)
    const api = installTurnstileApi()
    assert.equal(api.renderCalls.length, 0)

    await act(async () => {
      retryScript.dispatchEvent(new Event('load'))
    })

    assert.equal(api.renderCalls.length, 1)
    assert.deepEqual(errors, ['script error'])
  })

  test('does not remount after a widget error and ignores callbacks from the failed widget', async () => {
    const api = installTurnstileApi()
    const verified: string[] = []
    const errors: string[] = []
    const expired: string[] = []
    await renderTurnstile({
      siteKey: 'site-key',
      onVerify: (token) => verified.push(token),
      onExpire: () => expired.push('expired'),
      onError: () => errors.push('widget error'),
    })

    await act(async () => {
      api.renderCalls[0].options['error-callback']()
      api.renderCalls[0].options['error-callback']()
    })

    assert.deepEqual(errors, ['widget error'])
    assert.deepEqual(expired, [])
    assert.equal(api.renderCalls.length, 1)
    assert.ok(retryButton())

    await act(async () => retryButton().click())
    assert.equal(api.renderCalls.length, 2)
    api.renderCalls[0].options.callback('stale-token')
    assert.deepEqual(verified, [])

    api.renderCalls[1].options.callback('fresh-token')
    assert.deepEqual(verified, ['fresh-token'])
  })

  test('resets an expired widget without treating expiry as a permanent error', async () => {
    const api = installTurnstileApi()
    const verified: string[] = []
    const errors: string[] = []
    const expired: string[] = []
    await renderTurnstile({
      siteKey: 'site-key',
      onVerify: (token) => verified.push(token),
      onExpire: () => expired.push('expired'),
      onError: () => errors.push('error'),
    })

    await act(async () => {
      api.renderCalls[0].options['expired-callback']()
    })

    assert.deepEqual(expired, ['expired'])
    assert.deepEqual(errors, [])
    assert.deepEqual(api.reset, ['widget-1'])
    assert.equal(api.renderCalls.length, 1)

    api.renderCalls[0].options.callback('new-token')
    assert.deepEqual(verified, ['new-token'])
  })
})
