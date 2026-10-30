import{describe,it,expect}from'vitest'
import{spokenFactUnits}from'../src/shared/spokenFacts'
import{knownQuantityFact}from'../src/shared/knownQuantity'
import{SpeechStreamDecoder}from'../src/shared/speechAnswer'
import type{GenerateAnswerRequest}from'../src/shared/types'
const base:GenerateAnswerRequest={requestId:'scalar',providerId:'mock',question:'只说数量，星岚项目维护了几条用例？',role:'产品经理',stage:'final',groundingLevel:5,answerLength:'standard',language:'zh',framework:'direct',transcriptContext:'',customInstructions:'',evidence:[],candidateContext:{sourceDocumentIds:['cv'],facts:['项目：星岚\n我维护11条检索用例。\n我记录4项问题。']}}
describe('verified scalar recovery after successful transport',()=>{
 it('projects only a uniquely corresponding literal amount and preserves provenance',()=>{
  const known=knownQuantityFact(base.question,spokenFactUnits(base).units)!
  expect(known.text).toBe('11条')
  const stream=new SpeechStreamDecoder(base,'facts-first-inference',4)
  stream.push('<<<SPARKCUE_NEEDS_INPUT_V1>>>请再确认维护数量。')
  expect(stream.completeVerifiedBody()).toBe('11条。\n')
  expect(stream.completeVerifiedBody()).toBe('')
  const done=stream.finish()
  expect(done.answer).toBe('11条。')
  expect(done.support.needsInput).toEqual([])
  expect(stream.currentNeedsInput()).toBe('')
  expect(done.support.verifiedBody).toMatchObject({kind:'known-quantity',factId:known.unit.id,modelNeedsInput:['请再确认维护数量。']})
  expect(done.support.sourceCheck?.used[0]).toMatchObject({quote:'我维护11条检索用例',text:known.unit.text})
  expect(done.support.sourceCheck?.factProjections).toEqual([{kind:'literal-quantity',factId:known.unit.id,sourceId:known.unit.sourceId,text:'11条'}])
 })
 it('does not overwrite a valid model answer or recover before successful completion',()=>{
  const stream=new SpeechStreamDecoder(base,'facts-first-inference',4)
  stream.push('<<<SPARKCUE_NEEDS_INPUT_V1>>>请确认数量。')
  expect(stream.finish().answer).toBe('')
  expect(stream.finish().support.verifiedBody).toBeUndefined()
  const normal=new SpeechStreamDecoder(base,'facts-first-inference',4)
  const unit=spokenFactUnits(base).units[0]
  expect(normal.push(`<<<F:${unit.id}>>>`)).toBe('11条。\n')
  expect(normal.completeVerifiedBody()).toBe('')
  expect(normal.finish().support.verifiedBody).toBeUndefined()
 })
 it('does not invent, total, convert units or choose an ambiguous field',()=>{
  for(const q of ['星海项目维护了几条用例？','新星岚项目维护了几条用例？','星岚二期项目维护了几条用例？','星岚项目维护了几份用例？','星岚项目维护了几条规则？','如果再维护几条用例呢？','星岚项目团队维护了几条用例？','星岚项目你和同事分别维护了几条用例？'])expect(knownQuantityFact(q,spokenFactUnits(base).units),q).toBeUndefined()
  expect(knownQuantityFact('你在星岚项目维护了几条用例？',spokenFactUnits(base).units)?.text).toBe('11条')
  const duplicate={...base,candidateContext:{...base.candidateContext!,facts:['项目：星岚\n我维护11条检索用例。\n我维护12条检索用例。']}}
  expect(knownQuantityFact(base.question,spokenFactUnits(duplicate).units)).toBeUndefined()
  const future={...base,question:'如果要维护几条用例，你会怎样准备？'}
  const stream=new SpeechStreamDecoder(future,'facts-first-inference',4);stream.push('<<<SPARKCUE_NEEDS_INPUT_V1>>>资料不足。')
  expect(stream.completeVerifiedBody()).toBe('')
 })
 it('uses the latest uniquely scoped explicit correction',()=>{
  const input={...base,question:'星岚项目按更正的口径维护了几条用例？',actualDialogue:{sessionId:'s',capturedAt:2,turns:[{id:'fix',speaker:'candidate' as const,label:'我',text:'更正一下，实际维护了13条检索用例，不是11条。',timestamp:1}]}}
  const stream=new SpeechStreamDecoder(input,'facts-first-inference',4)
  stream.push('<<<SPARKCUE_NEEDS_INPUT_V1>>>请再确认13条。')
  expect(stream.completeVerifiedBody()).toBe('13条。\n')
  expect(stream.finish().support.sourceCheck?.used[0].sourceId).toBe('turn:fix')
 })
})
