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
import { useRouterState } from '@tanstack/react-router'
import { MessageCircle, Minus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'

const WECHAT_GREETING_NOTE = 'omnigate'
const COLLAPSED_STORAGE_KEY = 'wechat_contact_widget_collapsed'

export function WechatContactWidget() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(COLLAPSED_STORAGE_KEY) !== 'false'
    } catch {
      return true
    }
  })

  if (pathname.startsWith('/setup')) return null

  const toggle = (next: boolean) => {
    setCollapsed(next)
    try {
      window.localStorage.setItem(COLLAPSED_STORAGE_KEY, String(next))
    } catch {
      /* storage unavailable */
    }
  }

  if (collapsed) {
    return (
      <button
        type='button'
        onClick={() => toggle(false)}
        aria-label={t('Contact via WeChat')}
        title={t('Contact via WeChat')}
        className='fixed right-4 bottom-4 z-40 flex size-12 items-center justify-center rounded-full bg-[#07C160] text-white shadow-lg transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-[#07C160]/50 focus-visible:outline-none'
      >
        <MessageCircle className='size-6' />
      </button>
    )
  }

  return (
    <div className='bg-popover text-popover-foreground ring-foreground/10 animate-in fade-in-0 zoom-in-95 fixed right-4 bottom-4 z-40 w-56 rounded-xl p-3 shadow-xl ring-1'>
      <div className='mb-2 flex items-center justify-between gap-2'>
        <div className='flex items-center gap-1.5 text-sm font-semibold'>
          <MessageCircle className='size-4 text-[#07C160]' />
          {t('Contact via WeChat')}
        </div>
        <Button
          variant='ghost'
          size='icon-sm'
          onClick={() => toggle(true)}
          aria-label={t('Collapse')}
          title={t('Collapse')}
        >
          <Minus />
        </Button>
      </div>
      <img
        src='/wechat-qr.png'
        alt={t('WeChat QR code')}
        width={200}
        height={200}
        className='aspect-square w-full rounded-lg border bg-white p-1.5'
      />
      <p className='text-muted-foreground mt-2 text-xs leading-relaxed'>
        {t('Top-ups, questions, or one-on-one AI consulting')}
      </p>
      <div className='mt-1.5 flex items-center gap-1 text-xs'>
        <span className='text-muted-foreground'>
          {t('Friend request note:')}
        </span>
        <code className='bg-muted rounded px-1.5 py-0.5 font-mono font-semibold'>
          {WECHAT_GREETING_NOTE}
        </code>
        <CopyButton
          value={WECHAT_GREETING_NOTE}
          variant='ghost'
          className='size-6'
          iconClassName='size-3.5'
          tooltip={t('Copy')}
          aria-label={t('Copy')}
        />
      </div>
    </div>
  )
}
