import type { KnowledgeDocumentType } from './types'

/** Classify primary purpose; an incidental mention in a disclaimer must not win. */
export function inferDocumentType(name: string, content: string): KnowledgeDocumentType {
  const fileName = name.toLowerCase()
  if (/(?:简历|resume|(?:^|[._\s-])cv(?:[._\s-]|$))/iu.test(fileName)) return 'resume'
  if (/(?:职位描述|岗位描述|招聘|(?:^|[._\s-])jd(?:[._\s-]|$)|job[._\s-]*description)/iu.test(fileName)) return 'job-description'
  if (/(?:作品集|portfolio)/iu.test(fileName)) return 'portfolio'
  if (/(?:项目资料|项目文档|project[._\s-]*material|project)/iu.test(fileName)) return 'project'

  const opening = content.slice(0, 2500)
  const heading = (pattern: RegExp): boolean => opening.split(/\r?\n/gu).some((line) => pattern.test(line.replace(/^\s*#{1,4}\s*/u, '').trim()))
  if (heading(/^(?:岗位职责|任职要求|职位要求|招聘要求|岗位需求)(?:\s|$)/u)) return 'job-description'
  if (heading(/^(?:项目背景|项目目标|项目概述|本人行动|可核验结果|角色与团队)(?:\s|$)/u)) return 'project'
  if (heading(/^(?:个人信息|教育经历|实习经历|工作经历|求职意向|专业技能)(?:\s|$)/u)) return 'resume'
  if (/(?:岗位职责|任职要求|job description)/iu.test(opening)) return 'job-description'
  if (/(?:简历|resume|教育经历|工作经历)/iu.test(opening)) return 'resume'
  if (/(?:项目|project)/iu.test(opening)) return 'project'
  return 'other'
}
