export type ProviderId = 'google' | 'openai' | 'anthropic' | 'openrouter'

export type DefaultModel = {
  value: string
  hint?: string
}

export type ProviderMeta = {
  id: ProviderId
  displayName: string
  short: string
  getKeyUrl: string
  keyPlaceholder: string
  defaultModel: string
  defaultModels: DefaultModel[]
}

export const PROVIDER_IDS: ProviderId[] = ['google', 'openai', 'anthropic', 'openrouter']

export const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  google: {
    id: 'google',
    displayName: 'Google Gemini',
    short: 'Gemini',
    getKeyUrl: 'https://aistudio.google.com/apikey',
    keyPlaceholder: 'AIza...',
    defaultModel: 'gemini-2.5-flash',
    defaultModels: [
      { value: 'gemini-2.5-flash', hint: '推薦 — 快且便宜,多模態' },
      { value: 'gemini-2.5-pro', hint: '最準、較貴' },
      { value: 'gemini-2.5-flash-lite', hint: '最省成本' },
    ],
  },
  openai: {
    id: 'openai',
    displayName: 'OpenAI',
    short: 'OpenAI',
    getKeyUrl: 'https://platform.openai.com/api-keys',
    keyPlaceholder: 'sk-...',
    defaultModel: 'gpt-4o',
    defaultModels: [
      { value: 'gpt-4o', hint: '多模態,穩定' },
      { value: 'gpt-4o-mini', hint: '便宜版' },
    ],
  },
  anthropic: {
    id: 'anthropic',
    displayName: 'Anthropic Claude',
    short: 'Claude',
    getKeyUrl: 'https://console.anthropic.com/settings/keys',
    keyPlaceholder: 'sk-ant-...',
    defaultModel: 'claude-sonnet-4-6',
    defaultModels: [
      { value: 'claude-opus-4-7', hint: '最強,貴' },
      { value: 'claude-sonnet-4-6', hint: '推薦,平衡' },
      { value: 'claude-haiku-4-5', hint: '快且便宜' },
    ],
  },
  openrouter: {
    id: 'openrouter',
    displayName: 'OpenRouter',
    short: 'OpenRouter',
    getKeyUrl: 'https://openrouter.ai/keys',
    keyPlaceholder: 'sk-or-...',
    defaultModel: 'google/gemini-2.5-flash',
    defaultModels: [
      { value: 'google/gemini-2.5-flash', hint: '經 OpenRouter 打 Gemini' },
      { value: 'anthropic/claude-sonnet-4.6', hint: '經 OpenRouter 打 Claude' },
      { value: 'openai/gpt-4o', hint: '經 OpenRouter 打 GPT' },
    ],
  },
}
