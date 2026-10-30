import{describe,it,expect}from'vitest'
import{effectiveAnswerPolicy}from'../src/shared/answerPolicy'
import{spokenFactUnits}from'../src/shared/spokenFacts'
import{SpeechStreamDecoder}from'../src/shared/speechAnswer'
import type{GenerateAnswerRequest}from'../src/shared/types'
const base:GenerateAnswerRequest={requestId:'chat-boundary',providerId:'mock',question:'规则看上去很细，但大家记不住。',interactionMode:'chat',role:'产品经理',stage:'final',groundingLevel:7,answerLength:'standard',language:'zh',framework:'direct',transcriptContext:'',customInstructions:'',evidence:[],candidateContext:{sourceDocumentIds:['cv'],facts:['我复核7条分流规则。']}}
const decode=(raw:string,input=base)=>{const stream=new SpeechStreamDecoder(input,'facts-first-inference',4);const answer=stream.push(raw)+stream.finish().text;return{answer,support:stream.finish().support}}
describe('current stance, past process, and unknown preferences',()=>{
 it('keeps a present recommendation without inventing previous action',()=>{
  const text='我更倾向先做小范围验证，因为规则更容易改，也能减少返工。'
  expect(decode(text).answer).toBe(text+'\n')
  expect(decode('我更倾向先验证，因为我以前主导全部规则开发。').answer).toBe('')
  expect(decode('当时我更倾向直接发布，因为一直这样做。').answer).toBe('')
 })
 it('does not turn an omitted personal subject after a source fact into a general method',()=>{
  const result=decode('我复核7条分流规则。做的就是先归类工单，再确定规则优先级。')
  expect(result.answer).toBe('我复核7条分流规则。\n')
  expect(result.support.sourceCheck?.rejected.length).toBeGreaterThan(0)
  expect(decode('我复核7条分流规则。如果由我来处理，我会先归类问题。').answer).toContain('如果由我来处理')
 })
 it('keeps unknown life preferences separate from professional opinions',()=>{
  const input={...base,question:'你最喜欢哪项运动？',interactionMode:'question' as const}
  expect(effectiveAnswerPolicy(input).kind).toBe('personal-fact')
  expect(spokenFactUnits(input).units).toEqual([])
  const result=decode('<<<SPARKCUE_SUPPORT_V1>>>{}',input)
  expect(result.answer).toBe('')
  expect(result.support.needsInput?.[0]).toContain('尚无明确来源')
  expect(decode('我喜欢打篮球。',input).answer).toBe('')
  expect(effectiveAnswerPolicy({...base,question:'你如何理解规则的可维护性？'}).allowKnowledge).toBe(true)
  expect(effectiveAnswerPolicy({...base,question:'你最喜欢哪种设计模式，为什么？'}).kind).not.toBe('personal-fact')
 })
 it('retains a stated actual preference and does not use a project to invent one',()=>{
  const input={...base,question:'你有什么爱好？',candidateContext:{sourceDocumentIds:['cv'],facts:['我喜欢徒步。','我负责运动App的兴趣标签。']}}
  const units=spokenFactUnits(input).units
  expect(units.map(unit=>unit.text)).toEqual(['我喜欢徒步'])
  expect(decode(`<<<F:${units[0].id}>>>`,input).answer).toBe('我喜欢徒步。\n')
 })
})
