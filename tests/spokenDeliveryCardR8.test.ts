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
