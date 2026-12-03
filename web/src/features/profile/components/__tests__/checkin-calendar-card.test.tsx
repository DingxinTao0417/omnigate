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
import { toast } from 'sonner'

import type { CheckinStatusResponse } from '../../types'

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
  'EventTarget',
  'MutationObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const

for (const key of domGlobals) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: domWindow[key],
  })
}

const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { QueryClient, QueryClientProvider } =
  await import('@tanstack/react-query')
const { api } = await import('@/lib/api')
const { useAuthStore } = await import('@/stores/auth-store')
const i18next = (await import('i18next')).default
const { initReactI18next } = await import('react-i18next')
await i18next.use(initReactI18next).init({
  lng: 'en',
  resources: {
    en: {
      translation: {
        'Check in now': 'Check in now',
        'Daily Check-in': 'Daily Check-in',
        'Available after a successful recharge or redemption.':
          'Available after a successful recharge or redemption.',
        'Turnstile is enabled but site key is empty.':
          'Turnstile is enabled but site key is empty.',
        'Security Check': 'Security Check',
        'Check-in successful! Received': 'Check-in successful! Received',
        'Check-in failed': 'Check-in failed',
        Retry: 'Retry',
      },
    },
  },
})
const { CheckinCalendarCard } = await import('../checkin-calendar-card')
const reactTestGlobals = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}
reactTestGlobals.IS_REACT_ACT_ENVIRONMENT = true

type RenderOptions = {
  callback: (token: string) => void
  'error-callback': () => void
  'expired-callback': () => void
}

type RenderedCard = {
  container: HTMLDivElement
  queryClient: InstanceType<typeof QueryClient>
  root: ReturnType<typeof createRoot>
}

const cleanups: Array<() => Promise<void>> = []
const originalAdapter = api.defaults.adapter
const originalToastError = toast.error
let errors: string[] = []
let postRequests: Array<{ url?: string; skipBusinessError?: boolean }> = []
let checkinStatus: CheckinStatusResponse
let postResult: {
  success: boolean
  message?: string
  data?: { quota_awarded: number }
} = {
  success: true,
  data: { quota_awarded: 1 },
}

function statusResponse(eligible: boolean): CheckinStatusResponse {
  return {
    enabled: true,
    eligible,
    stats: {
      checked_in_today: false,
      total_checkins: 0,
      total_quota: 0,
      checkin_count: 0,
      records: [],
    },
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    })
    if (condition()) return
  }
  assert.fail('Timed out waiting for the expected UI state')
}

async function renderCard(
  props: Partial<React.ComponentProps<typeof CheckinCalendarCard>> = {}
): Promise<RenderedCard> {
  const container = document.createElement('div')
  document.body.append(container)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const root = createRoot(container)
  cleanups.push(async () => {
    await act(async () => root.unmount())
    queryClient.clear()
    container.remove()
  })
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <CheckinCalendarCard
          checkinEnabled
          turnstileEnabled={false}
          turnstileSiteKey=''
          {...props}
        />
      </QueryClientProvider>
    )
  })
  await waitFor(() => container.textContent?.includes('Check in now') === true)
  return { container, queryClient, root }
}

function checkinButton(): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === 'Check in now'
  )
  assert.ok(button)
  return button
}

function installTurnstileApi(): RenderOptions[] {
  const renderCalls: RenderOptions[] = []
  window.turnstile = {
    render: (_element, options) => {
      renderCalls.push(options as RenderOptions)
      return `widget-${renderCalls.length}`
    },
    remove: () => undefined,
    reset: () => undefined,
  }
  return renderCalls
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
  document.querySelector('#cf-turnstile')?.remove()
  delete window.turnstile
  api.defaults.adapter = originalAdapter
  toast.error = originalToastError
  useAuthStore.getState().auth.reset()
})

describe('CheckinCalendarCard check-in flow', () => {
  test('disables check-in without a request when the user is not eligible', async () => {
    postRequests = []
    checkinStatus = statusResponse(false)
    api.defaults.adapter = async (config) => {
      if (config.method === 'post') {
        postRequests.push({
          url: config.url,
          skipBusinessError: config.skipBusinessError,
        })
      }
      return {
        data: { success: true, data: checkinStatus },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    useAuthStore.getState().auth.setUser({
      id: 42,
      username: 'eligible-user',
      role: 1,
    })

    const rendered = await renderCard()

    assert.equal(checkinButton().disabled, true)
    assert.match(
      rendered.container.textContent || '',
      /Available after a successful recharge or redemption\./
    )
    await act(async () => checkinButton().click())
    assert.equal(postRequests.length, 0)
  })

  test('uses the current user ID to isolate cached check-in eligibility', async () => {
    postRequests = []
    checkinStatus = statusResponse(true)
    api.defaults.adapter = async (config) => ({
      data: { success: true, data: checkinStatus },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    })
    useAuthStore.getState().auth.setUser({
      id: 42,
      username: 'first-user',
      role: 1,
    })
    const rendered = await renderCard()
    assert.equal(checkinButton().disabled, false)

    checkinStatus = statusResponse(false)
    await act(async () => {
      useAuthStore.getState().auth.setUser({
        id: 43,
        username: 'second-user',
        role: 1,
      })
    })
    await act(async () => {
      rendered.root.render(
        <QueryClientProvider client={rendered.queryClient}>
          <CheckinCalendarCard
            checkinEnabled
            turnstileEnabled={false}
            turnstileSiteKey=''
          />
        </QueryClientProvider>
      )
    })

    await waitFor(() => checkinButton().disabled)
    assert.match(
      rendered.container.textContent || '',
      /Available after a successful recharge or redemption\./
    )
  })

  test('opens verification on the first click without posting and sends the encoded token after verification', async () => {
    postRequests = []
    checkinStatus = statusResponse(true)
    api.defaults.adapter = async (config) => {
      if (config.method === 'post') {
        postRequests.push({
          url: config.url,
          skipBusinessError: config.skipBusinessError,
        })
      }
      return {
        data:
          config.method === 'post'
            ? postResult
            : { success: true, data: checkinStatus },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    useAuthStore.getState().auth.setUser({
      id: 42,
      username: 'verified-user',
      role: 1,
    })
    const renderCalls = installTurnstileApi()
    await renderCard({
      turnstileEnabled: true,
      turnstileSiteKey: 'site-key',
    })

    await act(async () => checkinButton().click())

    assert.equal(postRequests.length, 0)
    assert.ok(document.querySelector('[role="dialog"]'))
    assert.equal(renderCalls.length, 1)

    await act(async () => renderCalls[0].callback('token+/='))

    assert.equal(postRequests.length, 1)
    assert.equal(
      postRequests[0].url,
      '/api/user/checkin?turnstile=token%2B%2F%3D'
    )
    assert.equal(postRequests[0].skipBusinessError, true)
  })

  test('shows a business failure toast only once when business error handling is skipped', async () => {
    postRequests = []
    errors = []
    toast.error = ((message: string) => {
      errors.push(message)
    }) as typeof toast.error
    checkinStatus = statusResponse(true)
    postResult = { success: false, message: 'Check-in failed' }
    api.defaults.adapter = async (config) => {
      if (config.method === 'post') {
        postRequests.push({
          url: config.url,
          skipBusinessError: config.skipBusinessError,
        })
      }
      return {
        data:
          config.method === 'post'
            ? postResult
            : { success: true, data: checkinStatus },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    useAuthStore.getState().auth.setUser({
      id: 42,
      username: 'failed-user',
      role: 1,
    })
    await renderCard()

    await act(async () => checkinButton().click())
    await waitFor(() => errors.length > 0)

    assert.equal(postRequests.length, 1)
    assert.equal(postRequests[0].skipBusinessError, true)
    assert.deepEqual(errors, ['Check-in failed'])
  })

  test('blocks check-in and explains the configuration error when Turnstile has no site key', async () => {
    postRequests = []
    checkinStatus = statusResponse(true)
    api.defaults.adapter = async (config) => ({
      data: { success: true, data: checkinStatus },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    })
    useAuthStore.getState().auth.setUser({
      id: 42,
      username: 'misconfigured-user',
      role: 1,
    })
    const rendered = await renderCard({
      turnstileEnabled: true,
      turnstileSiteKey: '',
    })

    assert.equal(checkinButton().disabled, true)
    assert.match(
      rendered.container.textContent || '',
      /Turnstile is enabled but site key is empty\./
    )
    await act(async () => checkinButton().click())
    assert.equal(postRequests.length, 0)
    assert.equal(document.querySelector('[role="dialog"]'), null)
  })
})
