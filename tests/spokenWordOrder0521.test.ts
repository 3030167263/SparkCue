import {describe,it,expect} from 'vitest'
import {spokenFactUnits,matchesSpokenFact} from '../src/shared/spokenFacts'
import {SpeechStreamDecoder} from '../src/shared/speechAnswer'
import type {GenerateAnswerRequest} from '../src/shared/types'
const input:GenerateAnswerRequest={requestId:'bounded-order',providerId:'mock',question:'你如何理解分类规则和处理成本？',role:'产品经理',stage:'final',language:'zh',groundingLevel:5,answerLength:'standard',framework:'direct',transcriptContext:'',customInstructions:'',evidence:[],candidateContext:{sourceDocumentIds:['cv'],facts:['项目：星港（简称 SG）\n我校验12条分类规则。\n团队完成系统发布。']}}
const decode=(raw:string)=>{const stream=new SpeechStreamDecoder(input,'facts-first-inference',4);return stream.push(raw)+stream.finish().text}
describe('bounded event word order and complete comma continuations',()=>{
 it('permits only an explicit source event and unchanged first-person action',()=>{
  const unit=spokenFactUnits(input).units.find(unit=>unit.baseText==='我校验12条分类规则')!
  for(const text of ['我在星港项目里校验过12条分类规则。','我在星港项目校验了12条分类规则。','我在SG里校验12条分类规则。'])expect(matchesSpokenFact(text,unit),text).toBe(true)
  for(const text of ['我在星海项目里校验12条分类规则。','我在星港项目里校验21条分类规则。','我在星港项目里主导规则开发。','我在星港项目里没有校验12条分类规则。','我们在星港项目里校验12条分类规则。'])expect(matchesSpokenFact(text,unit),text).toBe(false)
  const team=spokenFactUnits(input).units.find(unit=>unit.baseText==='团队完成系统发布')!
  expect(matchesSpokenFact('我在星港项目里完成系统发布。',team)).toBe(false)
 })
 it('keeps conditions with the following main clause after a verified action',()=>{
  const answer=decode('我在星港项目里校验过12条分类规则，能看出规则一多，执行成本就可能增加。')
  expect(answer).toBe('在星港项目中，我校验12条分类规则。\n能看出规则一多，执行成本就可能增加。\n')
  expect(answer).not.toContain('规则一多。')
 })
 it('does not lose an unsupported personal action in an otherwise valid continuation',()=>{
  const answer=decode('我在星港项目里校验12条分类规则，我以前独立开发规则引擎，因此积累了丰富经验。')
  expect(answer).toBe('在星港项目中，我校验12条分类规则。\n')
 })
 it('never renders a bare connector when it has no following sentence',()=>{
  expect(decode('也。')).toBe('')
  expect(decode('也。\n我在星港项目里校验12条分类规则。')).toBe('也在星港项目中，我校验12条分类规则。\n')
 })
 it('preserves the result at every packet boundary',()=>{
  const raw='我在星港项目里校验12条分类规则，规则越多，执行成本就可能增加。', expected=decode(raw)
  for(let i=0;i<=raw.length;i++){const stream=new SpeechStreamDecoder(input,'facts-first-inference',4);expect(stream.push(raw.slice(0,i))+stream.push(raw.slice(i))+stream.finish().text).toBe(expected)}
 })
 it('keeps a later body marker and its text out of the visible gap prompt',()=>{
  const context={...input,question:'你当时主导预算审批的过程是什么？',candidateContext:{sourceDocumentIds:['cv'],facts:[]}}
  const raw='<<<SPARKCUE_NEEDS_INPUT_V1>>>请补充预算审批的本人动作。\n<<<T:q1>>>我主导审批并节省一半预算。\n<<<SPARKCUE_SUPPORT_V1>>>{}'
  const expected='请补充预算审批的本人动作。'
  for(let i=0;i<=raw.length;i++){
   const stream=new SpeechStreamDecoder(context,'facts-first-inference',4)
   stream.push(raw.slice(0,i))
   expect(stream.currentNeedsInput()).not.toMatch(/<<<|T:q1|节省一半/)
   stream.push(raw.slice(i))
   const done=stream.finish()
   expect(done.answer).toBe('')
   expect(done.support.needsInput).toEqual([expected])
   expect(done.support.status).toBe('partial')
   expect(done.support.parts?.needsInput).toBe('invalid')
  }
 })
})
