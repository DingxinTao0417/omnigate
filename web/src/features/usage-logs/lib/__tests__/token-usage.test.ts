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
import { describe, test } from 'node:test'

import { getLogTokenUsage } from '../format'

describe('usage log token usage', () => {
  test('adds cache read and write tokens to legacy Claude input tokens', () => {
    const usage = getLogTokenUsage(
      { prompt_tokens: 1 },
      {
        claude: true,
        cache_tokens: 100,
        cache_creation_tokens: 50,
      }
    )

    assert.deepEqual(usage, {
      inputTokens: 151,
      cacheReadTokens: 100,
      cacheWriteTokens: 50,
    })
  })

  test('keeps the aggregate cache write total when split values are incomplete', () => {
    const usage = getLogTokenUsage(
      { prompt_tokens: 1 },
      {
        claude: true,
        cache_tokens: 100,
        cache_creation_tokens: 50,
        cache_creation_tokens_5m: 10,
        cache_creation_tokens_1h: 20,
      }
    )

    assert.equal(usage.inputTokens, 151)
    assert.equal(usage.cacheWriteTokens, 50)
  })

  test('prefers the normalized cache write total from newer logs', () => {
    const usage = getLogTokenUsage(
      { prompt_tokens: 1 },
      {
        claude: true,
        cache_tokens: 100,
        cache_creation_tokens: 50,
        cache_creation_tokens_5m: 10,
        cache_creation_tokens_1h: 20,
        cache_write_tokens: 60,
      }
    )

    assert.equal(usage.inputTokens, 161)
    assert.equal(usage.cacheWriteTokens, 60)
  })

  test('uses input_tokens_total without adding Claude cache tokens twice', () => {
    const usage = getLogTokenUsage(
      { prompt_tokens: 0 },
      {
        claude: true,
        input_tokens_total: 161531,
        cache_tokens: 159755,
        cache_creation_tokens: 1776,
      }
    )

    assert.equal(usage.inputTokens, 161531)
  })

  test('does not add cache tokens to OpenAI prompt tokens', () => {
    const usage = getLogTokenUsage(
      { prompt_tokens: 1000 },
      {
        cache_tokens: 200,
        cache_creation_tokens: 100,
      }
    )

    assert.equal(usage.inputTokens, 1000)
  })

  test('does not add cached content tokens to Gemini prompt tokens', () => {
    const usage = getLogTokenUsage(
      { prompt_tokens: 105 },
      {
        cache_tokens: 7,
      }
    )

    assert.equal(usage.inputTokens, 105)
  })

  test('falls back to prompt tokens when other data is missing', () => {
    const usage = getLogTokenUsage({ prompt_tokens: 42 }, null)

    assert.deepEqual(usage, {
      inputTokens: 42,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
  })
})
