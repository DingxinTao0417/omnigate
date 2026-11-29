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
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatTimestamp } from '@/lib/format'

import { getModerationHits, type ModerationHit } from './api'

const USER_STATUS_DISABLED = 2
const FREEZE_THRESHOLD = 5

function sourceLabel(
  source: string,
  t: (key: string) => string
): string {
  switch (source) {
    case 'sensitive_word':
      return t('Sensitive word')
    case 'upstream_prompt':
      return t('Upstream prompt block')
    case 'upstream_output':
      return t('Upstream output filter')
    default:
      return source
  }
}

export function ModerationHits() {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')
  const [sample, setSample] = useState<ModerationHit | null>(null)

  const query = useQuery({
    queryKey: ['moderation-hits', page, search],
    queryFn: async () => {
      const res = await getModerationHits(page, search)
      if (!res.success || !res.data) {
        throw new Error(res.message || t('Could not load moderation hits.'))
      }
      return res.data
    },
  })

  const items = query.data?.items ?? []
  const total = query.data?.total ?? 0
  const pageSize = query.data?.page_size || 20
  const pageCount = Math.max(1, Math.ceil(total / pageSize))

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Moderation')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <p className='text-muted-foreground mb-3 max-w-3xl text-sm'>
          {t(
            'Sensitive-word blocks and upstream safety rejections are listed here. A long enough upstream prompt block is added to the rejection pool. An account freezes after 5 hits.'
          )}
        </p>
        <form
          className='mb-3 flex gap-2'
          onSubmit={(event) => {
            event.preventDefault()
            setPage(1)
            setSearch(keyword.trim())
          }}
        >
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t('Search username, request ID, or model')}
            className='max-w-sm'
          />
          <Button type='submit' variant='outline'>
            {t('Search')}
          </Button>
          <Button
            type='button'
            variant='outline'
            onClick={() => void query.refetch()}
          >
            {t('Refresh')}
          </Button>
        </form>

        {query.isError ? (
          <p className='text-destructive text-sm'>
            {t('Could not load moderation hits.')}
          </p>
        ) : null}

        <div className='rounded-lg border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Time')}</TableHead>
                <TableHead>{t('User')}</TableHead>
                <TableHead>{t('Model')}</TableHead>
                <TableHead>{t('Source')}</TableHead>
                <TableHead>{t('Matched')}</TableHead>
                <TableHead>{t('Hits')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.isLoading ? (
                <TableRow>
                  <TableCell colSpan={8} className='text-muted-foreground'>
                    {t('Loading...')}
                  </TableCell>
                </TableRow>
              ) : null}
              {!query.isLoading && items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className='text-muted-foreground'>
                    {t('No moderation hits yet.')}
                  </TableCell>
                </TableRow>
              ) : null}
              {items.map((hit) => (
                <TableRow key={hit.id}>
                  <TableCell className='whitespace-nowrap'>
                    {formatTimestamp(hit.created_at)}
                  </TableCell>
                  <TableCell>
                    <div className='font-medium'>{hit.username || hit.user_id}</div>
                    <div className='text-muted-foreground text-xs'>
                      {hit.ip}
                    </div>
                  </TableCell>
                  <TableCell className='max-w-40 truncate'>
                    {hit.model_name}
                  </TableCell>
                  <TableCell>{sourceLabel(hit.source, t)}</TableCell>
                  <TableCell className='max-w-48 truncate'>
                    {hit.matched}
                    {hit.blocked ? (
                      <div className='text-muted-foreground text-xs'>
                        {t('In rejection pool')}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {hit.hit_count}/{FREEZE_THRESHOLD}
                  </TableCell>
                  <TableCell>
                    {hit.user_status === USER_STATUS_DISABLED ? (
                      <Badge variant='destructive'>{t('Frozen')}</Badge>
                    ) : (
                      <Badge variant='outline'>{t('Active')}</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      onClick={() => setSample(hit)}
                    >
                      {t('View sample')}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className='text-muted-foreground mt-3 flex items-center justify-between text-sm'>
          <span>
            {t('Page {{current}} of {{total}}', {
              current: page,
              total: pageCount,
            })}
          </span>
          <div className='flex gap-2'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              {t('Previous')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={page >= pageCount}
              onClick={() => setPage((current) => current + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        </div>
      </SectionPageLayout.Content>

      <Dialog open={sample !== null} onOpenChange={(open) => !open && setSample(null)}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('Sample')}</DialogTitle>
          </DialogHeader>
          <p className='text-muted-foreground text-xs break-all'>
            {t('Request ID')}: {sample?.request_id}
          </p>
          <pre className='bg-muted max-h-80 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap'>
            {sample?.sample || t('No prompt text was captured for this hit.')}
          </pre>
        </DialogContent>
      </Dialog>
    </SectionPageLayout>
  )
}
