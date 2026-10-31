import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { SpeechSupportCard } from '../src/renderer/src/components/SpeechSupportCard'
import { CHAT_ACKNOWLEDGEMENT_MESSAGE } from '../src/shared/spokenDelivery'
import type { SpeechAnswerSupport } from '../src/shared/types'

it('renders the actual delivery problem visibly outside collapsed details', () => {
  const support: SpeechAnswerSupport = { version: 3, status: 'partial', citations: [], supplements: [], warnings: [],
    sourceCheck: { used: [], rejected: [], missingSlots: [], deliveryIssues: [{ code: 'chat-acknowledgement-only', message: CHAT_ACKNOWLEDGEMENT_MESSAGE }] } }
  const html = renderToStaticMarkup(createElement(SpeechSupportCard, { support }))
  expect(html).not.toContain('部分辅助信息尚未完成')
  expect(html).toContain(`role="status" data-testid="spoken-delivery-issue">${CHAT_ACKNOWLEDGEMENT_MESSAGE}</p>`)
  expect(html.indexOf('data-testid="spoken-delivery-issue"')).toBeLessThan(html.indexOf('<details'))
})

it('renders legacy support without inventing a delivery failure', () => {
  const support: SpeechAnswerSupport = { version: 2, status: 'complete', citations: [], supplements: [], warnings: [] }
  expect(renderToStaticMarkup(createElement(SpeechSupportCard, { support }))).not.toContain('spoken-delivery-issue')
})
it('distinguishes received, missing and unverified plan sections using readable descriptions', () => {
  const support: SpeechAnswerSupport = { version: 3, status: 'partial', citations: [], supplements: [], warnings: [], sourceCheck: { used: [], rejected: [], missingSlots: [], planCoverage: [{ partId: 'q1', slots: [
    { id: 'path', description: '主处理路径', status: 'received' }, { id: 'completion', description: '完成标准', status: 'missing' }, { id: 'test', description: '验证办法', status: 'unverified' }
  ] }] } }
  const html = renderToStaticMarkup(createElement(SpeechSupportCard, { support }))
  expect(html).not.toContain('部分辅助信息尚未完成')
  expect(html).toContain('本轮方案段落尚有缺项')
  expect(html).toContain('主处理路径：已收到对应正文')
  expect(html).toContain('完成标准：未收到有效的对应段落')
  expect(html).toContain('验证办法：未标记，暂不能自动核对')
  expect(html).toContain('段落是否充分回应问题仍需核对')
})
