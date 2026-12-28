import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildFeedbackMailto,
  FEEDBACK_SUBMIT_COOLDOWN_MS,
  MAX_FEEDBACK_RESPONSE_BYTES,
  resetFeedbackCooldown,
  submitFeedback,
  type FeedbackPayload,
} from './feedback'

const payload: FeedbackPayload = {
  feedbackId: 'FB-20260927-ABC123',
  category: 'problem',
  message: '界面出现错误',
  createdAt: '2026-09-27T00:00:00Z',
  diagnostics: {
    appVersion: '2.0.1',
    runtime: 'Web',
    platform: 'test',
    viewport: '1000x800',
    theme: '秋河',
    articleStats: '5 字',
    warnings: '无',
    pageUrl: 'https://example.com/?token=private-secret#draft=private-article',
  },
}

describe('Feedback privacy/acknowledgement red team (mock network)', () => {
  beforeEach(() => {
    resetFeedbackCooldown()
    vi.stubGlobal('window', {
      location: { href: 'https://example.com/' },
      setTimeout,
      clearTimeout,
    })
    vi.stubEnv('VITE_FEEDBACK_ENDPOINT', 'https://feedback.invalid/submit')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it('removes query and fragment secrets from diagnostics in email drafts', () => {
    const body = new URL(buildFeedbackMailto(payload)).searchParams.get('body')!
    expect(body).not.toContain('private-secret')
    expect(body).not.toContain('private-article')
  })
  it('does not send unknown payload properties to custom endpoints', async () => {
    const fetch = vi.fn(async () => new Response('{"accepted":true}'))
    vi.stubGlobal('fetch', fetch)
    await submitFeedback(
      Object.assign({}, payload, { articleContent: 'PRIVATE ARTICLE', apiKey: 'PRIVATE KEY' }),
    )
    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: expect.not.stringContaining('PRIVATE') }),
    )
  })
  it('requires an explicit receipt instead of treating HTTP 200 as acceptance', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"accepted":false}')),
    )
    await expect(submitFeedback(payload)).rejects.toThrow()
  })
  it('does not allow non-HTTP local endpoint protocols', async () => {
    vi.stubEnv('VITE_FEEDBACK_ENDPOINT', 'ftp://localhost/submit')
    const fetch = vi.fn(async () => new Response('{"accepted":true}'))
    vi.stubGlobal('fetch', fetch)
    await expect(submitFeedback(payload)).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('bounds HTTPS feedback responses to 64 KB and cancels oversized streams', async () => {
    const cancel = vi.fn()
    const oversizedBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_FEEDBACK_RESPONSE_BYTES + 1024).fill(0x20))
      },
      cancel,
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(oversizedBody, { status: 200 })),
    )
    await expect(submitFeedback(payload)).rejects.toThrow('响应过大')
    expect(cancel).toHaveBeenCalled()
  })

  it('enforces a 5-second cooldown between feedback submissions', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async () => new Response('{"accepted":true}'))
    vi.stubGlobal('fetch', fetch)

    await expect(submitFeedback(payload)).resolves.toBe('endpoint')
    await expect(submitFeedback(payload)).rejects.toThrow('提交过于频繁')
    expect(fetch).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(FEEDBACK_SUBMIT_COOLDOWN_MS)
    await expect(submitFeedback(payload)).resolves.toBe('endpoint')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
