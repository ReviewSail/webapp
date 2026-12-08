export const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages'
export const ANTHROPIC_API_VERSION = '2026-10-21'
export const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5'
export const MAX_DRAFT_TOKENS = 240

export function isAnthropicEnabled(options: {
  isPreviewProject: boolean
  apiKey?: string
  provider?: string
  previewEnabled?: string
  productionEnabled?: string
}): boolean {
  if (!options.apiKey || options.provider !== 'anthropic') return false
  return options.isPreviewProject
    ? options.previewEnabled === 'true'
    : options.productionEnabled === 'true'
}

type AnthropicRequest = {
  url: string
  init: RequestInit
}

export function buildAnthropicRequest(options: {
  apiKey: string
  model?: string
  systemPrompt: string
  userMessage: string
}): AnthropicRequest {
  return {
    url: ANTHROPIC_MESSAGES_URL,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
        'anthropic-version': ANTHROPIC_API_VERSION,
      },
      body: JSON.stringify({
        model: options.model?.trim() || DEFAULT_ANTHROPIC_MODEL,
        max_tokens: MAX_DRAFT_TOKENS,
        system: options.systemPrompt,
        messages: [{ role: 'user', content: options.userMessage }],
      }),
    },
  }
}

export function extractAnthropicDraft(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || !('content' in payload) || !Array.isArray(payload.content)) {
    return ''
  }

  return payload.content
    .filter((block): block is { type: 'text'; text: string } => (
      Boolean(block)
      && typeof block === 'object'
      && 'type' in block
      && block.type === 'text'
      && 'text' in block
      && typeof block.text === 'string'
    ))
    .map(block => block.text.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 2_000)
}
