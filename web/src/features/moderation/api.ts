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
import { api } from '@/lib/api'

export interface ModerationHit {
  id: number
  user_id: number
  username: string
  token_name: string
  request_id: string
  model_name: string
  ip: string
  source: string
  matched: string
  sample: string
  blocked: boolean
  created_at: number
  user_status: number
  hit_count: number
}

interface ModerationHitsResponse {
  success: boolean
  message?: string
  data?: {
    page: number
    page_size: number
    total: number
    items: ModerationHit[]
  }
}

export async function getModerationHits(page: number, keyword: string) {
  const res = await api.get<ModerationHitsResponse>('/api/moderation/hits', {
    params: { p: page, page_size: 20, keyword },
  })
  return res.data
}
