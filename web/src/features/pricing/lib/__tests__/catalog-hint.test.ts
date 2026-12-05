import { describe, expect, it } from 'vitest'

import type { PricingModel } from '../../types'
import {
  buildCatalogHints,
  pickExampleModel,
  pickGptExample,
} from '../catalog-hint'

function model(name: string, ratio: number): PricingModel {
  return {
    id: 0,
    model_name: name,
    quota_type: 0,
    model_ratio: ratio,
    completion_ratio: 1,
    enable_groups: [],
  }
}

describe('catalog hints', () => {
  const models = [
    model('claude-haiku-5-5', 0.1),
    model('claude-sonnet-5-5', 1),
    model('claude-opus-5-5', 2),
    model('gpt-6-astra', 1.5),
  ]

  it('picks a sonnet name for the coding example and a gpt name separately', () => {
    const names = models.map((item) => item.model_name)
    expect(pickExampleModel(names)).toBe('claude-sonnet-5-5')
    expect(pickGptExample(names)).toBe('gpt-6-astra')
    expect(pickExampleModel([])).toBe('')
  })

  it('marks the cheapest model as everyday and the sonnet as coding', () => {
    const hints = buildCatalogHints(models)
    expect(hints.get('claude-haiku-5-5')?.badge).toBe('everyday')
    expect(hints.get('claude-sonnet-5-5')?.badge).toBe('coding')
    expect(hints.get('gpt-6-astra')?.badge).toBeUndefined()
    expect(hints.get('claude-opus-5-5')?.fallbackKey).toContain('Claude model')
  })
})
