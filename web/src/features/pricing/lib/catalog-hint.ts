import type { PricingModel } from '../types'

export type CatalogBadge = 'everyday' | 'coding'

export type CatalogHint = {
  badge?: CatalogBadge
  /** i18n key used only when the model has no admin-written description. */
  fallbackKey: string
}

export function modelFamily(
  name: string
): 'claude' | 'gpt' | 'gemini' | 'other' {
  const normalized = name.toLowerCase()
  if (normalized.includes('claude')) return 'claude'
  if (normalized.includes('gemini')) return 'gemini'
  if (normalized.includes('gpt') || normalized.includes('codex')) return 'gpt'
  return 'other'
}

export function inputPrice(
  model: Pick<PricingModel, 'quota_type' | 'model_ratio' | 'model_price'>
): number {
  const price =
    model.quota_type === 0 ? model.model_ratio : model.model_price || 0
  return Number.isFinite(price) && price > 0 ? price : Number.POSITIVE_INFINITY
}

export function pickExampleModel(names: string[]): string {
  const usable = names.map((name) => name.trim()).filter(Boolean)
  if (usable.length === 0) return ''
  const sonnet = usable.find((name) => name.toLowerCase().includes('sonnet'))
  if (sonnet) return sonnet
  const claude = usable.find((name) => modelFamily(name) === 'claude')
  if (claude) return claude
  return usable[0]
}

export function pickGptExample(names: string[]): string {
  return names.find((name) => modelFamily(name) === 'gpt') || ''
}

const FALLBACK_KEYS = {
  claude:
    'Claude model on this site. Copy this name exactly; a tutorial name will fail.',
  gpt: 'GPT model on this site. Copy this name exactly into Codex or OpenAI clients.',
  gemini:
    'Gemini model on this site. Copy this name exactly. Gemini CLI cannot use this gateway.',
  other: 'Copy this model name exactly. Names from other sites will not work.',
} as const

export function buildCatalogHints(
  models: PricingModel[]
): Map<string, CatalogHint> {
  const named = models.filter((model) => model.model_name)
  const hints = new Map<string, CatalogHint>()
  if (named.length === 0) return hints

  const cheapest = named.reduce((best, model) =>
    inputPrice(model) < inputPrice(best) ? model : best
  )
  const codingName = pickExampleModel(named.map((model) => model.model_name))

  for (const model of named) {
    const family = modelFamily(model.model_name)
    const hint: CatalogHint = { fallbackKey: FALLBACK_KEYS[family] }
    if (model.model_name === codingName && family === 'claude') {
      hint.badge = 'coding'
    } else if (model.model_name === cheapest.model_name) {
      hint.badge = 'everyday'
    }
    hints.set(model.model_name, hint)
  }

  return hints
}
