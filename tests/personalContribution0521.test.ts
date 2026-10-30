import {describe,it,expect} from 'vitest'
import {effectiveAnswerPolicy} from '../src/shared/answerPolicy'
import {spokenFactUnits} from '../src/shared/spokenFacts'
import {SpeechStreamDecoder} from '../src/shared/speechAnswer'
import type {GenerateAnswerRequest} from '../src/shared/types'
const request:GenerateAnswerRequest={requestId:'own-part',providerId:'mock',question:'你个人做的部分再清楚一点。',role:'产品经理',stage:'final',groundingLevel:5,answerLength:'standard',language:'zh',framework:'direct',transcriptContext:'',customInstructions:'',evidence:[],candidateContext:{sourceDocumentIds:['cv'],facts:['项目：北辰\n我核对14份记录。\n我整理6项问题。\n团队完成工具发布；主管决定范围。\n项目：南桥\n我核验9条规则。']},actualDialogue:{sessionId:'s',capturedAt:3,turns:[{id:'q1',speaker:'interviewer',label:'面试官',text:'北辰项目里，团队和你分别做了什么？',timestamp:1},{id:'a1',speaker:'candidate',label:'我',text:'团队发布工具，我核对14份记录。',timestamp:2}]}}
const bodies=(input=request)=>spokenFactUnits(input).units.map(unit=>unit.baseText??unit.text)
describe('personal contribution follows actual event and owns only personal facts',()=>{
 it('recognizes a neutral follow-up as personal experience rather than open discussion',()=>{
  const policy=effectiveAnswerPolicy(request)
  expect(policy.kind).toBe('experience');expect(policy.allowMethods).toBe(false)
  expect(bodies()).toEqual(['我核对14份记录','我整理6项问题'])
 })
 it('skips repeated personal narrowing turns to find the actual event',()=>{
  const input={...request,actualDialogue:{...request.actualDialogue!,turns:[...request.actualDialogue!.turns,{id:'q2',speaker:'interviewer' as const,label:'面试官',text:'你本人那部分。',timestamp:3}]}}
  expect(bodies(input)).toEqual(bodies())
 })
 it('uses a newly named event instead of keeping the previous one',()=>{
  expect(bodies({...request,question:'南桥项目中你个人做的部分呢？'})).toEqual(['我核验9条规则'])
  expect(bodies({...request,question:'未知项目中你个人做的部分呢？'})).toEqual([])
 })
 it('does not infer an event when actual dialogue is unavailable',()=>{
  expect(bodies({...request,actualDialogue:undefined})).toEqual([])
 })
 it('does not let the team or manager become the answer to a personal-only follow-up',()=>{
  const stream=new SpeechStreamDecoder(request,'facts-first-inference',4)
  const answer=stream.push('团队完成工具发布。主管决定范围。我核对14份记录。')+stream.finish().text
  expect(answer).toBe('在北辰项目中，我核对14份记录。\n')
 })
 it('keeps future contribution questions in the methods path',()=>{
  expect(effectiveAnswerPolicy({...request,question:'如果让你负责，你个人会怎么处理？'}).allowMethods).toBe(true)
 })
 it('accepts a list of exact own actions without asserting its introductory count',()=>{
  const stream=new SpeechStreamDecoder(request,'facts-first-inference',4)
  const answer=stream.push('我具体做的是两块：一是核对14份记录，二是整理6项问题。')+stream.finish().text
  expect(answer).toBe('在北辰项目中，我核对14份记录。\n在北辰项目中，我整理6项问题。\n')
 })
 it('does not let an enumerated unknown action or changed number pass',()=>{
  for(const raw of ['一是核对140份记录。','二是主导工具发布。','一是没有核对14份记录。']){
   const stream=new SpeechStreamDecoder(request,'facts-first-inference',4)
   expect(stream.push(raw)+stream.finish().text).toBe('')
  }
 })
})
