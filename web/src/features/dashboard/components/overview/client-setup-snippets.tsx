import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { PUBLIC_API_BASE_URL } from '@/lib/constants'

function Snippet(props: { label: string; value: string }) {
  const { t } = useTranslation()

  return (
    <div className='bg-background/70 rounded-xl border p-3'>
      <div className='mb-1.5 flex items-center justify-between gap-2'>
        <span className='text-xs font-medium'>{props.label}</span>
        <CopyButton
          value={props.value}
          variant='ghost'
          className='size-7'
          tooltip={t('Copy')}
          aria-label={t('Copy')}
        />
      </div>
      <pre className='text-muted-foreground overflow-x-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap'>
        {props.value}
      </pre>
    </div>
  )
}

export function ClientSetupSnippets(props: {
  model: string
  gptModel: string
}) {
  const { t } = useTranslation()
  const model = props.model || t('Copy a name from the model square')
  const gptModel = props.gptModel || model
  const openaiBase = `${PUBLIC_API_BASE_URL}/v1`
  const anthropicBase = PUBLIC_API_BASE_URL

  const claudeCode = [
    `export ANTHROPIC_BASE_URL="${anthropicBase}"`,
    'export ANTHROPIC_AUTH_TOKEN="sk-你的密钥"',
    `export ANTHROPIC_MODEL="${model}"`,
  ].join('\n')

  const codex = [
    'model_provider = "omnigate"',
    `model = "${gptModel}"`,
    '',
    '[model_providers.omnigate]',
    `base_url = "${openaiBase}"`,
    'env_key = "OMNIGATE_API_KEY"',
    'wire_api = "responses"',
  ].join('\n')

  return (
    <section className='bg-card rounded-2xl border p-4 shadow-xs sm:p-5'>
      <div className='mb-3 flex flex-col gap-1'>
        <h3 className='text-sm font-semibold'>{t('Paste into your client')}</h3>
        <p className='text-muted-foreground text-xs leading-relaxed'>
          {t(
            'The model name must match the model square exactly. OpenAI-compatible tools use the /v1 address; Claude Code does not.'
          )}
        </p>
      </div>
      <div className='grid gap-2 lg:grid-cols-2'>
        <Snippet label={t('OpenAI-compatible Base URL')} value={openaiBase} />
        <Snippet label={t('Anthropic Base URL')} value={anthropicBase} />
        <Snippet label={t('Claude Code')} value={claudeCode} />
        <Snippet label='Codex' value={codex} />
      </div>
      <p className='text-muted-foreground mt-3 text-xs'>
        {t(
          'A new key is shown in full only when you copy it. Store it before leaving the keys page.'
        )}
      </p>
    </section>
  )
}
