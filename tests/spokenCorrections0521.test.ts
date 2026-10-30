import {describe,it,expect} from 'vitest'
import {spokenFactUnits,spokenFactRegistry} from '../src/shared/spokenFacts'
import {SpeechStreamDecoder} from '../src/shared/speechAnswer'
import type {GenerateAnswerRequest} from '../src/shared/types'
const base:GenerateAnswerRequest={requestId:'number-priority',providerId:'mock',question:'按更正后的口径，锦帆项目实际整理了多少条记录？',role:'产品经理',stage:'final',groundingLevel:5,answerLength:'standard',language:'zh',framework:'direct',transcriptContext:'',customInstructions:'',evidence:[],candidateContext:{sourceDocumentIds:['cv'],facts:['项目：锦帆\n我整理17条记录。\n我核对4份报表。']},actualDialogue:{sessionId:'s',capturedAt:3,turns:[{id:'q',speaker:'interviewer',label:'面试官',text:'整理的是17条记录吗？',timestamp:1},{id:'fix',speaker:'candidate',label:'我',text:'更正一下，实际整理了19条记录，不是17条。',timestamp:2}]}}
describe('unambiguous explicit candidate numeric corrections',()=>{
 it('replaces only the unchanged personal assertion while retaining original source locations',()=>{
  const units=spokenFactUnits(base).units, corrected=units.find(unit=>unit.correction)!
  expect(corrected.text).toBe('在锦帆项目中，我实际整理了19条记录')
  expect(corrected.sourceId).toBe('turn:fix')
  expect(base.actualDialogue!.turns[1].text.slice(corrected.start,corrected.end)).toBe(corrected.quote)
  expect(corrected.eventScope?.sourceId).toBe('fact:1')
  expect(units.some(unit=>unit.baseText==='我整理17条记录')).toBe(false)
  expect(units.some(unit=>unit.baseText==='我核对4份报表')).toBe(true)
  expect(spokenFactRegistry(base)).toContain('本场最新明确数字更正')
  expect(base.candidateContext!.facts[0]).toContain('我整理17条记录')
  const stream=new SpeechStreamDecoder(base,'facts-first-inference',4)
  expect(stream.push(`<<<F:${corrected.id}>>>`)+stream.finish().text).toBe('在锦帆项目中，我实际整理了19条记录。\n')
 })
 it('does not accept the superseded number as a body assertion',()=>{
  const stream=new SpeechStreamDecoder(base,'facts-first-inference',4)
  expect(stream.push('我在锦帆项目里整理17条记录。')+stream.finish().text).toBe('')
 })
 it('does not relocate a correction across multiple matching events',()=>{
  const input={...base,candidateContext:{...base.candidateContext!,facts:[...base.candidateContext!.facts,'项目：青禾\n我整理17条记录。']}}
  expect(spokenFactUnits(input).units.some(unit=>unit.correction)).toBe(false)
 })
 it('uses an explicitly named project without duplicating context or changing another project',()=>{
  const input={...base,candidateContext:{...base.candidateContext!,facts:[...base.candidateContext!.facts,'项目：青禾\n我整理17条记录。']},actualDialogue:{...base.actualDialogue!,turns:[{...base.actualDialogue!.turns[1],text:'更正一下，在锦帆项目中，我实际整理了19条记录。'}]}}
  const corrected=spokenFactUnits(input).units.find(unit=>unit.correction)!
  expect(corrected.text).toBe('在锦帆项目中，我实际整理了19条记录')
  const unknown={...input,actualDialogue:{...input.actualDialogue,turns:[{...input.actualDialogue.turns[0],text:'更正一下，在未知项目中，我实际整理了19条记录。'}]}}
  expect(spokenFactUnits(unknown).units.some(unit=>unit.correction)).toBe(false)
 })
 it('does not choose between conflicting original numeric statements or changed units',()=>{
  for(const extra of ['\n我整理18条记录。','\n我整理17份记录。']){
   const input={...base,candidateContext:{...base.candidateContext!,facts:[base.candidateContext!.facts[0]+extra]}}
   if(extra.includes('18条'))expect(spokenFactUnits(input).units.some(unit=>unit.correction)).toBe(false)
   else expect(spokenFactUnits(input).units.find(unit=>unit.correction)?.baseText).toContain('19条')
  }
  const input={...base,candidateContext:{...base.candidateContext!,facts:['项目：锦帆\n我整理17份记录。']}}
  expect(spokenFactUnits(input).units.some(unit=>unit.correction)).toBe(false)
 })
 it('does not promote uncertainty, changed actions, or an interviewer assertion',()=>{
  for(const text of ['更正一下，可能实际整理了19条记录。','更正一下，我主导制作19份预算。']){
   const input={...base,actualDialogue:{...base.actualDialogue!,turns:[{...base.actualDialogue!.turns[1],text}]}}
   expect(spokenFactUnits(input).units.some(unit=>unit.correction)).toBe(false)
  }
  const input={...base,actualDialogue:{...base.actualDialogue!,turns:[{...base.actualDialogue!.turns[1],speaker:'interviewer' as const}]}}
  expect(spokenFactUnits(input).units.some(unit=>unit.correction)).toBe(false)
  const identity={...base,candidateContext:{...base.candidateContext!,facts:['我叫张2024。']},actualDialogue:{...base.actualDialogue!,turns:[{...base.actualDialogue!.turns[1],text:'更正一下，我叫张2025。'}]}}
  expect(spokenFactUnits(identity).units.some(unit=>unit.correction)).toBe(false)
 })
 it('uses the latest explicit correction without mutating previous dialogue',()=>{
  const input={...base,actualDialogue:{...base.actualDialogue!,turns:[...base.actualDialogue!.turns,{id:'fix2',speaker:'candidate' as const,label:'我',text:'更正一下，实际整理了21条记录，不是19条。',timestamp:4}]}}
  const units=spokenFactUnits(input).units
  expect(units.find(unit=>unit.correction)?.text).toContain('21条记录')
  expect(units.filter(unit=>unit.correction)).toHaveLength(1)
  expect(units.some(unit=>unit.sourceId==='turn:fix' && unit.text.includes('实际整理'))).toBe(false)
 })
})
