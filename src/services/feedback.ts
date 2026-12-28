import {
  CATEGORY_LABELS,
  formatFeedbackBody,
  prepareFeedbackPayload,
  type FeedbackPayload,
} from './feedback-protocol'

export const FEEDBACK_EMAIL = 'callansel@agent.qq.com'
export const MAX_FEEDBACK_RESPONSE_BYTES = 64 * 1024
export const FEEDBACK_SUBMIT_COOLDOWN_MS = 5_000

let lastFeedbackSubmitAt = 0
let feedbackSubmitting = false

export function resetFeedbackCooldown(): void {
  lastFeedbackSubmitAt = 0
  feedbackSubmitting = false
}

export {
  createFeedbackId,
  formatFeedbackBody,
  type FeedbackCategory,
  type FeedbackDiagnostics,
  type FeedbackPayload,
} from './feedback-protocol'

export type FeedbackDelivery = 'endpoint' | 'email'

export function feedbackDeliveryMode(): FeedbackDelivery {
  return resolveFeedbackEndpoint() ? 'endpoint' : 'email'
}

export function buildFeedbackMailto(payload: FeedbackPayload): string {
  const subject = `[微信 Markdown 排版][${payload.feedbackId}][${CATEGORY_LABELS[payload.category]}]`
  const body = formatFeedbackBody(payload)
  return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

export function buildFeedbackFormData(payload: FeedbackPayload): FormData {
  const data = new FormData()
  data.set('来源', '微信 Markdown 排版')
  data.set('反馈编号', payload.feedbackId)
  data.set('反馈类型', CATEGORY_LABELS[payload.category])
  data.set('提交时间', payload.createdAt)
  data.set('反馈详情', formatFeedbackBody(payload))
  data.set(
    '_subject',
    `[微信 Markdown 排版][${payload.feedbackId}][${CATEGORY_LABELS[payload.category]}]`,
  )
  data.set('_template', 'table')
  data.set('_captcha', 'false')
  data.set('_honey', '')
  return data
}

async function readBoundedResponseJson(
  response: Response,
  maxBytes = MAX_FEEDBACK_RESPONSE_BYTES,
): Promise<{
  accepted?: boolean
  error?: string
  message?: string
  success?: boolean | string
} | null> {
  const headerLength = Number(response.headers?.get?.('content-length'))
  if (Number.isFinite(headerLength) && headerLength > maxBytes) {
    void response.body?.cancel?.().catch(() => undefined)
    throw new Error('反馈服务响应过大，请稍后重试')
  }

  let text = ''
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let totalBytes = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        totalBytes += value.byteLength
        if (totalBytes > maxBytes) {
          void reader.cancel().catch(() => undefined)
          throw new Error('反馈服务响应过大，请稍后重试')
        }
        text += decoder.decode(value, { stream: true })
      }
      text += decoder.decode()
    } finally {
      void reader.cancel().catch(() => undefined)
    }
  } else {
    text = await response.text()
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new Error('反馈服务响应过大，请稍后重试')
    }
  }

  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object'
      ? (parsed as {
          accepted?: boolean
          error?: string
          message?: string
          success?: boolean | string
        })
      : null
  } catch {
    return null
  }
}

export async function submitFeedback(payload: FeedbackPayload): Promise<FeedbackDelivery> {
  payload = prepareFeedbackPayload(payload)
  const endpoint = resolveFeedbackEndpoint()

  const now = Date.now()
  if (
    feedbackSubmitting ||
    (lastFeedbackSubmitAt > 0 && now - lastFeedbackSubmitAt < FEEDBACK_SUBMIT_COOLDOWN_MS)
  ) {
    throw new Error('提交过于频繁，请 5 秒后再试')
  }
  feedbackSubmitting = true
  lastFeedbackSubmitAt = now

  try {
    if (endpoint) {
      const controller = new AbortController()
      const timeout = window.setTimeout(() => controller.abort(), 12_000)
      try {
        const formSubmit = new URL(endpoint).hostname === 'formsubmit.co'
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: formSubmit
            ? { Accept: 'application/json' }
            : { 'Content-Type': 'application/json' },
          body: formSubmit
            ? buildFeedbackFormData(payload)
            : JSON.stringify({ product: 'markdown-to-wechat', ...payload }),
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        })
        const result = await readBoundedResponseJson(response)
        if (!response.ok) {
          throw new Error(result?.error || `反馈服务暂时不可用（${response.status}）`)
        }
        if (formSubmit && String(result?.success) !== 'true') {
          throw new Error(result?.message || '反馈服务暂时不可用')
        }
        if (!formSubmit && result?.accepted !== true)
          throw new Error('反馈服务未确认接收，请稍后重试')
        return 'endpoint'
      } finally {
        window.clearTimeout(timeout)
      }
    }

    const mailto = buildFeedbackMailto(payload)
    if (window.electronAPI?.openFeedbackEmail) {
      await window.electronAPI.openFeedbackEmail(mailto)
    } else {
      window.location.assign(mailto)
    }
    return 'email'
  } finally {
    feedbackSubmitting = false
  }
}

function resolveFeedbackEndpoint(): string | null {
  if (window.electronAPI?.openFeedbackEmail) return null
  const configured = import.meta.env.VITE_FEEDBACK_ENDPOINT?.trim()
  if (!configured) return null

  const endpoint = new URL(configured, window.location.href)
  const localEndpoint = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
  if (
    (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && localEndpoint)) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash
  ) {
    throw new Error('反馈服务必须使用 HTTPS')
  }
  return endpoint.toString()
}
