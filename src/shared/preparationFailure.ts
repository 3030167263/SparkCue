import type { KnowledgeDocument } from './types'
import { matchPreparationQuote } from './preparationSources'

export type PreparationFailureCode = 'invalid-json' | 'invalid-source' | 'output-limit' | 'timeout' | 'request-failed' | 'authentication' | 'quota' | 'rate-limit' | 'network' | 'configuration' | 'stale-input' | 'model-unavailable' | 'unsupported-parameters'
export interface PreparationIssue {
  field: string
  reason: 'unknown-document' | 'document-type' | 'quote-format' | 'quote-short' | 'quote-long' | 'quote-mismatch' | 'role-structure' | 'source-scope'
  explanation: string
  documentId?: string
  documentName?: string
  modelQuote?: string
}
export interface PreparationFailure { code: PreparationFailureCode; action: string; issue?: PreparationIssue; httpStatus?: number; outputLimit?: number; legacy?: boolean }
export class PreparationResultError extends Error {
  constructor(readonly code: PreparationFailureCode, message: string, readonly issue?: PreparationIssue) { super(message); this.name = 'PreparationResultError' }
}

/** Cosmetic compatibility returns the original range, never model-created facts. */
export function preparationSource(source: unknown, documents: KnowledgeDocument[], field: string, max: number, allowedTypes?: string[]): { documentId: string; quote: string; match: 'exact' | 'format-compatible'; modelQuote: string } {
  const item = source as { documentId?: unknown; quote?: unknown } | null
  const documentId = typeof item?.documentId === 'string' ? item.documentId : undefined
  const document = documents.find((doc) => doc.id === documentId)
  const quote = typeof item?.quote === 'string' ? item.quote : undefined
  const reject = (reason: PreparationIssue['reason'], explanation: string): never => {
    throw new PreparationResultError('invalid-source', '准备引用不在实际发送的原文中，未采用本次结果。', {
      field, reason, explanation, ...(documentId ? { documentId } : {}), ...(document ? { documentName: document.name } : {}), ...(quote !== undefined ? { modelQuote: quote } : {})
    })
  }
  if (!document) reject('unknown-document', '模型填写的资料编号不在本次发送的材料中。')
  if (allowedTypes && !allowedTypes.includes(document!.type)) reject('document-type', '这项个人事实引用了不允许的材料类型；JD等岗位资料不能当作本人经历。')
  if (quote === undefined) reject('quote-format', '模型没有返回文字形式的原文引用。')
  if (quote!.trim().length < 6) reject('quote-short', '引用少于6个字，不符合当前准备格式。需要模型选择更完整的连续原文，不需要你修改真实经历。')
  if (quote!.length > max) reject('quote-long', `引用超过本项${max}字上限。需要模型选取较短的连续原文。`)
  const matched = matchPreparationQuote(document!.content, quote!)
  if (!matched) reject('quote-mismatch', '引用无法在对应材料中定位；已兼容空白与等价标点，事实改写、拼接或错误来源仍不通过。')
  return { documentId: document!.id, quote: matched!.quote, match: matched!.match, modelQuote: quote! }
}

export function preparationFailureGuide(code: PreparationFailureCode): { title: string; explanation: string; steps: string[] } {
  const guides: Record<PreparationFailureCode, { title: string; explanation: string; steps: string[] }> = {
    'invalid-source': { title: '结果依据未通过检查', explanation: '模型已经返回内容。这不等于你的简历有问题；先看下方具体失败项。', steps: ['打开对应材料，确认软件读到的原文是否完整、是否属于本场面试。', '如果原文正确，不用改写经历或放宽校验。可换准备模型后重新准备。', '如果原文为空或OCR读错，先在资料库修正或重新导入，再回到本场应用材料。'] },
    'output-limit': { title: '返回内容被输出上限截断', explanation: '准备结果未完整返回，不能作为成功结果使用。', steps: ['查看本次准备输出上限，打开设置调整准备额度。', '也可选择较快的准备模型，或减少本次已应用的补充材料。', '确认调整后重新准备；当前简历、JD及旧有效结果保留。'] },
    'invalid-json': { title: '模型返回格式不完整', explanation: '软件无法读取完整准备结构，不代表资料已损坏。', steps: ['若修改过岗位准备规则，检查是否保留结构格式和原文引用要求。', '可更换准备模型，再手动重试。'] },
    timeout: { title: '等待准备结果超时', explanation: '等待时间结束，未把未完成结果当作成功。', steps: ['检查网络，或选择较快的准备模型。', '减少本次材料后重试；也可先直接开始面试。'] },
    authentication: { title: '模型服务未接受密钥', explanation: '本次收到401或403响应。', steps: ['进入模型连接，检查当前厂商的Key及模型权限。', '保存后再重新准备，不需要重新导入简历。'] },
    quota: { title: '模型服务额度不足', explanation: '本次收到额度不足响应。', steps: ['检查该厂商账户余额和可用额度，或选择其他已配置模型。', '处理后手动重试。'] },
    'unsupported-parameters': { title: '模型未接受准备参数', explanation: '服务返回400或422，请查看本次错误指出的字段。', steps: ['打开“模型与规则 → 查看实际请求”，核对错误字段、模型及接口。', '按该模型支持范围调整准备输出额度或思考设置。若没有指出字段，请保留详情反馈，不要反复改写简历。'] },
    'rate-limit': { title: '模型服务限制了请求频率', explanation: '本次收到429响应。', steps: ['稍后再试，避免连续点击重试。', '也可更换可用的准备模型。'] },
    network: { title: '未能完成网络连接', explanation: '本次没有取得可用的完整模型响应。', steps: ['检查网络、代理和当前厂商连接地址。', '连接恢复后手动重试。'] },
    configuration: { title: '准备条件尚未就绪', explanation: '资料绑定、准备规则或模型配置需要检查。', steps: ['确认主简历和唯一JD都已绑定。', '检查准备规则是否启用、模型是否已配置Key。'] },
    'stale-input': { title: '准备期间资料或配置发生变化', explanation: '旧结果与当前材料不一致，因此没有采用。', steps: ['先完成材料、岗位和模型设置。', '使用当前设置重新准备。'] },
    'model-unavailable': { title: '所选模型或接口不可用', explanation: '模型服务返回了404响应。', steps: ['在模型连接刷新可用模型列表，并检查高级连接地址。', '选择可用准备模型后再试。'] },
    'request-failed': { title: '后台准备未完成', explanation: '本次记录不足以确定单一原因，请查看错误详情。', steps: ['核对准备模型和已绑定材料。', '保留错误详情再手动重试，避免反复无反馈地等待。'] }
  }
  return guides[code] ?? guides['request-failed']
}

export function preparationIssueGuide(issue: PreparationIssue): ReturnType<typeof preparationFailureGuide> {
  const steps: Record<PreparationIssue['reason'], string[]> = {
    'unknown-document': ['确认本场已绑定主简历和JD，需要的补充材料已经应用。', '如果材料已绑定，模型仍用了错误编号，请检查准备规则或更换准备模型，再手动重试。不要为配合模型修改资料编号。'],
    'document-type': ['在准备规则中保留“个人事实只引用简历或本人项目资料”。岗位要求应放在岗位分析中。', '原简历不需要改写。检查规则或换模型后，再重新准备。'],
    'quote-format': ['检查准备规则，要求引用返回为文字，并保留完整结果格式。', '确认后手动重试；仍返回错误格式时可更换准备模型。'],
    'quote-short': ['要求准备模型选择至少6个字的完整连续原文，而不是只引用姓名或短标签。', '不用扩写真实姓名或经历。检查准备规则或换模型后，再手动重试。'],
    'quote-long': ['按下方提示的字数上限，要求模型选取较短的连续原文，不把多段内容拼接为一条引用。', '不需要删除原材料。检查准备规则或换模型后，再手动重试。'],
    'quote-mismatch': ['点击“查看对应资料原文”，对照未采用的引用，检查原文是否读取完整。', '原文正确时，在准备规则中要求连续复制原文，保留标点、空格和换行，不将概括作为引用。也可更换准备模型。', '原文确有OCR错误时，先在资料库修正或重新导入，再回本场应用材料。处理后点击重试，校验规则保持不变。'],
    'role-structure': ['根据本次错误详情，检查岗位准备规则是否保留必需的岗位分析结构。', '不需要修改简历事实。检查规则或换模型后，再手动重试。'],
    'source-scope': ['按下方指出的材料要求检查引用范围：岗位要求应来自本场JD，公司文化不能套用简历里的旧公司。', '检查岗位准备规则，或更换准备模型后重试；不要把模型推测手动写成真实资料。']
  }
  const titles: Record<PreparationIssue['reason'], string> = { 'unknown-document': '模型引用了本次未发送的资料', 'document-type': '本人事实引用了错误类型的材料', 'quote-format': '模型没有返回有效的文字引用', 'quote-short': '本条原文引用过短', 'quote-long': '本条原文引用过长', 'quote-mismatch': '本条引用与资料原文不一致', 'role-structure': '本次岗位分析结构不完整', 'source-scope': '本项分析引用范围不正确' }
  if (issue.reason === 'source-scope') {
    const required = /旧公司/u.test(issue.explanation) ? '公司与文化分析应引用目标公司的JD或本场公司材料，不能套用简历中的旧公司。'
      : /经历匹配/u.test(issue.explanation) ? '经历匹配必须同时引用本场简历和JD，不能只用岗位要求证明本人经历。'
      : /两处/u.test(issue.explanation) ? '资料冲突需要保留至少两处真实引用，才能展示冲突双方。'
      : '这项岗位分析必须引用本场JD，不能只用简历或其他材料推定岗位要求。'
    steps['source-scope'] = [required, '检查岗位准备规则，或更换准备模型后手动重试；原材料保持不变。']
  }
  return { title: titles[issue.reason] ?? '本次引用检查未通过', explanation: issue.explanation, steps: steps[issue.reason] ?? preparationFailureGuide('invalid-source').steps }
}
