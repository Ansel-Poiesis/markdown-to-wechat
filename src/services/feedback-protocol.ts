export const FEEDBACK_PRODUCT = 'markdown-to-wechat'
export const FEEDBACK_SCHEMA = 'TASTELAB_FEEDBACK_V1'

export type FeedbackCategory = 'problem' | 'suggestion' | 'experience' | 'other'

export interface FeedbackDiagnostics {
  appVersion: string
  runtime: string
  platform: string
  viewport: string
  theme: string
  articleStats: string
  warnings: string
  pageUrl: string
}

export interface FeedbackPayload {
  feedbackId: string
  category: FeedbackCategory
  message: string
  contact?: string
  diagnostics?: FeedbackDiagnostics
  createdAt: string
}

export const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  problem: '问题反馈',
  suggestion: '功能建议',
  experience: '体验意见',
  other: '其他反馈',
}

export function createFeedbackId(now = new Date(), randomValue = Math.random()): string {
  const date = now.toISOString().slice(0, 10).replaceAll('-', '')
  const sequence = Math.floor(randomValue * 36 ** 6)
    .toString(36)
    .padStart(6, '0')
    .toUpperCase()
  return `FB-${date}-${sequence}`
}

export function formatFeedbackBody(payload: FeedbackPayload): string {
  const lines = [
    `反馈编号：${payload.feedbackId}`,
    `反馈类型：${CATEGORY_LABELS[payload.category]}`,
    `提交时间：${payload.createdAt}`,
    '',
    '反馈内容：',
    payload.message.trim(),
    '',
    `联系方式：${payload.contact?.trim() || '未填写'}`,
  ]

  if (payload.diagnostics) {
    const diagnostics = payload.diagnostics
    lines.push(
      '',
      '--- 诊断信息 ---',
      `应用版本：${diagnostics.appVersion}`,
      `运行环境：${diagnostics.runtime}`,
      `系统平台：${diagnostics.platform}`,
      `视口尺寸：${diagnostics.viewport}`,
      `当前主题：${diagnostics.theme}`,
      `稿件统计：${diagnostics.articleStats}`,
      `预检信息：${diagnostics.warnings}`,
      `页面地址：${redactFeedbackPageUrl(diagnostics.pageUrl)}`,
      '隐私说明：未附带文章正文、草稿内容或剪贴板数据。',
    )
  }

  return lines.join('\n')
}

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/

export function redactFeedbackPageUrl(value: string): string {
  if (value === '[local-app]' || value === '[unavailable]' || value === 'file:///[local-app]') {
    return value
  }
  try {
    const url = new URL(value)
    if (url.protocol === 'file:') return 'file:///[local-app]'
    if (!['http:', 'https:'].includes(url.protocol)) return '[local-app]'
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return '[unavailable]'
  }
}

/** Explicitly project the transport payload; TypeScript does not remove extra runtime fields. */
export function prepareFeedbackPayload(payload: FeedbackPayload): FeedbackPayload {
  if (
    !/^FB-\d{8}-[A-Z0-9]{6}$/.test(payload.feedbackId) ||
    !isFeedbackCategory(payload.category) ||
    typeof payload.message !== 'string' ||
    payload.message.trim().length < 5 ||
    payload.message.length > 1200 ||
    (payload.contact != null &&
      (typeof payload.contact !== 'string' || payload.contact.length > 120)) ||
    typeof payload.createdAt !== 'string' ||
    !ISO_TIMESTAMP_RE.test(payload.createdAt) ||
    !Number.isFinite(Date.parse(payload.createdAt))
  ) {
    throw new Error('反馈内容格式无效')
  }
  let diagnostics: FeedbackDiagnostics | undefined
  if (payload.diagnostics) {
    if (!isFeedbackDiagnostics(payload.diagnostics)) throw new Error('反馈诊断格式无效')
    const source = payload.diagnostics
    diagnostics = {
      appVersion: source.appVersion,
      runtime: source.runtime,
      platform: source.platform,
      viewport: source.viewport,
      theme: source.theme,
      articleStats: source.articleStats,
      warnings: source.warnings,
      pageUrl: redactFeedbackPageUrl(source.pageUrl),
    }
    if (Object.values(diagnostics).some((value) => value.length > 500))
      throw new Error('反馈诊断过长')
  }
  return {
    feedbackId: payload.feedbackId,
    category: payload.category,
    message: payload.message,
    contact: payload.contact,
    createdAt: payload.createdAt,
    diagnostics,
  }
}

export function formatMachineFeedbackBlock(payload: FeedbackPayload): string {
  const data = JSON.stringify({
    schemaVersion: 1,
    product: FEEDBACK_PRODUCT,
    ...payload,
  })
  return [`--- ${FEEDBACK_SCHEMA} ---`, data, `--- END_${FEEDBACK_SCHEMA} ---`].join('\n')
}

export function extractMachineFeedbackPayload(content: string): FeedbackPayload | null {
  const startMarker = `--- ${FEEDBACK_SCHEMA} ---`
  const endMarker = `--- END_${FEEDBACK_SCHEMA} ---`
  const start = content.indexOf(startMarker)
  const end = content.indexOf(endMarker, start + startMarker.length)
  if (start < 0 || end < 0) return null

  const raw = content.slice(start + startMarker.length, end).trim()
  try {
    const parsed = JSON.parse(raw) as Partial<FeedbackPayload> & {
      schemaVersion?: number
      product?: string
    }
    if (
      parsed.schemaVersion !== 1 ||
      parsed.product !== FEEDBACK_PRODUCT ||
      typeof parsed.feedbackId !== 'string' ||
      !isFeedbackCategory(parsed.category) ||
      typeof parsed.message !== 'string' ||
      typeof parsed.createdAt !== 'string'
    ) {
      return null
    }
    return prepareFeedbackPayload({
      feedbackId: parsed.feedbackId,
      category: parsed.category,
      message: parsed.message,
      contact: parsed.contact,
      diagnostics: parsed.diagnostics,
      createdAt: parsed.createdAt,
    })
  } catch {
    return null
  }
}

export function extractFeedbackPayload(content: string): FeedbackPayload | null {
  const normalized = content.replaceAll('\r\n', '\n')
  const footerIndex = normalized.lastIndexOf('\n联系方式：')
  if (footerIndex < 0) return extractMachineFeedbackPayload(normalized)
  const footer = normalized.slice(footerIndex + 1)
  // Legacy senders appended a machine block. Markers quoted inside the message are user text.
  const machine = extractMachineFeedbackPayload(footer)
  if (machine) return machine

  const body = normalized.slice(0, footerIndex)
  const marker = /^反馈内容：[^\S\n]*\n/m.exec(body)
  if (!marker) return null
  const header = body.slice(0, marker.index)
  const feedbackId = readLine(header, '反馈编号')
  const categoryLabel = readLine(header, '反馈类型')
  const createdAt = readLine(header, '提交时间')
  const message = body.slice(marker.index + marker[0].length).trim()
  const contact = readLine(footer, '联系方式')
  const category = Object.entries(CATEGORY_LABELS).find(([, label]) => label === categoryLabel)?.[0]

  if (
    !feedbackId ||
    !/^FB-\d{8}-[A-Z0-9]{6}$/.test(feedbackId) ||
    !isFeedbackCategory(category) ||
    !createdAt ||
    !message
  ) {
    return null
  }

  const diagnostics = readDiagnostics(footer)
  try {
    return prepareFeedbackPayload({
      feedbackId,
      category,
      message,
      contact: contact && contact !== '未填写' ? contact : undefined,
      diagnostics,
      createdAt,
    })
  } catch {
    return null
  }
}

function readDiagnostics(content: string): FeedbackDiagnostics | undefined {
  const diagnostics = {
    appVersion: readLine(content, '应用版本'),
    runtime: readLine(content, '运行环境'),
    platform: readLine(content, '系统平台'),
    viewport: readLine(content, '视口尺寸'),
    theme: readLine(content, '当前主题'),
    articleStats: readLine(content, '稿件统计'),
    warnings: readLine(content, '预检信息'),
    pageUrl: readLine(content, '页面地址'),
  }
  return isFeedbackDiagnostics(diagnostics) ? diagnostics : undefined
}

function readLine(content: string, label: string): string | undefined {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return content.match(new RegExp(`(?:^|\\n)${escaped}：([^\\n]*)`))?.[1]?.trim()
}

function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return (
    value === 'problem' || value === 'suggestion' || value === 'experience' || value === 'other'
  )
}

function isFeedbackDiagnostics(value: unknown): value is FeedbackDiagnostics {
  if (!value || typeof value !== 'object') return false
  const diagnostics = value as Record<string, unknown>
  return [
    'appVersion',
    'runtime',
    'platform',
    'viewport',
    'theme',
    'articleStats',
    'warnings',
    'pageUrl',
  ].every((key) => typeof diagnostics[key] === 'string')
}
