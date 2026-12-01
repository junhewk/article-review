import assert from "node:assert/strict";
import {test} from "node:test";
import {passageStart, passageOpenUnit, passageTool} from "./passage-review.ts";
import {QUANTITATIVE_CONTEXT, quantitativeContext} from "./quantitative-context.ts";
import {CorrectableToolInput, ReviewError} from "./errors.ts";
const doc={sha256:"quant-context-control",segments:[
  {segment_id:"h1",kind:"heading",locator:"h1",text:"Measurement"},
  {segment_id:"a",kind:"paragraph",locator:"p1",text:"The response was measured at baseline before exposure. 🧭"},
  {segment_id:"h2",kind:"heading",locator:"h2",text:"Results"},
  {segment_id:"b",kind:"paragraph",locator:"p2",text:"The same response was measured only four weeks after exposure."}]};
const reconstruct=(ids:string[],gaps:any[]=[])=>({relevance:"applicable",explanation:"Source-bound measurements.",
  facts:[{role:"measurement",summary:"DO NOT TRANSFER THIS INTERPRETATION",selectionIds:ids}],scopeLimits:[],coverageGaps:gaps});
function first(document:any=doc,historical=false){
  const s=passageStart(document,null,"job","passage_scan",null,null,"","quantitative");
  if(historical)delete s.jobs[0].quantitativePolicy;
  const opened=passageOpenUnit(document,s,"job",s.units[0].id,"en");
  const read=passageTool(document,opened.state,opened.attemptId,"read_segment",{},"en");
  const frozen=passageTool(document,read.state,opened.attemptId,"save_method_reconstruction",reconstruct([read.result.selections[0].selectionId]),"en");
  const done=passageTool(document,frozen.state,opened.attemptId,"finish_segment",{},"en");
  return {state:done.state,oldId:read.result.selections[0].selectionId};
}
test("quantitative source context delivers exact original measurement facts with fresh current-task receipts before appraisal",()=>{
  const f=first(),o=passageOpenUnit(doc,f.state,"job",f.state.units[1].id,"en");
  assert.deepEqual(o.packet.quantitativePolicy,QUANTITATIVE_CONTEXT);
  assert.equal(o.contract.skill.name,"methodology-review");assert.match(o.contract.system,/measurement definitions\/timepoints/);
  assert.deepEqual(o.state.attempts[1].read,[]);assert.doesNotMatch(JSON.stringify(o.packet),/DO NOT TRANSFER|u1s1/);
  const r=passageTool(doc,o.state,o.attemptId,"read_segment",{},"en"),target=r.result.selections[0],context=r.result.methodContext.selections[0];
  assert.equal(context.quote,doc.segments[1].text);assert.notEqual(context.selectionId,f.oldId);
  assert.deepEqual(passageTool(doc,r.state,o.attemptId,"read_segment",{},"en").result.methodContext.selections[0],context);
  assert.throws(()=>passageTool(doc,r.state,o.attemptId,"save_method_reconstruction",reconstruct([f.oldId]),"en"),/actually read/);
  const fr=passageTool(doc,r.state,o.attemptId,"save_method_reconstruction",reconstruct([target.selectionId,context.selectionId]),"en");
  const proposal={concernDomain:"study_or_argument",kind:"inconsistency",targetSelectionId:target.selectionId,title:"Response timing",question:"Which measurement time applies?",
    reason:"The same response has two incompatible times.",impact:"Temporal interpretation",authorAnswer:"No different response or phase is specified.",
    evidenceSelectionIds:[target.selectionId,context.selectionId],support:"explicit_textual_difference",authorAnswerStatus:"does_not_answer",criterionId:"population",
    methodConsequence:"Measurement provenance is unclear.",methodEvidenceSelectionIds:[target.selectionId,context.selectionId],counterEvidenceSelectionIds:[]};
  assert.throws(()=>passageTool(doc,fr.state,o.attemptId,"save_candidate",{...proposal,targetSelectionId:context.selectionId},"en"),/inside the assigned/);
  const saved=passageTool(doc,fr.state,o.attemptId,"save_candidate",proposal,"en");
  assert.equal(saved.state.candidates.length,1);assert.equal(saved.state.candidates[0].evidence[1].quote,doc.segments[1].text);
});
test("historical quantitative jobs and other profiles are not upgraded; unknown policies fail closed",()=>{
  const f=first(doc,true),o=passageOpenUnit(doc,f.state,"job",f.state.units[1].id,"en");
  assert.equal(o.packet.quantitativePolicy,undefined);assert.equal(o.packet.methodContext,undefined);
  for(const focus of ["prose","qualitative-study","scoping-review","systematic-review","narrative-review"]){
    const s=passageStart(doc,null,"j","passage_scan",null,null,"",focus);assert.equal(s.jobs[0].quantitativePolicy,undefined);
  }
  for(const bad of [{...QUANTITATIVE_CONTEXT,maxCharacters:6001},{...QUANTITATIVE_CONTEXT,version:"unknown"}]){
    const s=passageStart(doc,null,"j","passage_scan",null,null,"","quantitative");s.jobs[0].quantitativePolicy=bad;
    assert.throws(()=>passageOpenUnit(doc,s,"j",s.units[0].id),/Unknown quantitative context policy/);
  }
  const current=first(),next=passageOpenUnit(doc,current.state,"job",current.state.units[1].id);delete next.state.attempts[1].quantitativePolicy;
  assert.throws(()=>passageTool(doc,next.state,next.attemptId,"read_segment",{}),/context policy changed/);
});
test("quantitative context retains the same bounded range union and excludes forged, unfinished or foreign facts",()=>{
  const d={segments:[{segment_id:"a",text:"🧭".repeat(7000)}]},q={selectionId:"old",blockId:"a",start:0,end:7000,quote:d.segments[0].text};
  const a={jobId:"j",mode:"scan",status:"complete",read:[q],reconstruction:{facts:[{summary:"UNTRANSFERRED",evidence:[q,q]}]}};
  const c=quantitativeContext(d,[a],"j",{spans:[]});assert.equal(c.characters,6000);assert.deepEqual(c.policy,QUANTITATIVE_CONTEXT);
  assert.deepEqual(c.omitted,[{blockId:"a",start:6000,end:7000}]);assert.doesNotMatch(JSON.stringify(c),/UNTRANSFERRED|old/);
  for(const bad of [{...a,status:"running"},{...a,jobId:"other"},{...a,read:[]}])assert.deepEqual(quantitativeContext(d,[bad],"j",{spans:[]}).spans,[]);
});
test("recorded quantitative context omissions receive bounded gap correction, not invented reading or accepted partial facts",()=>{
  const d={sha256:"quant-omission-control",segments:[{segment_id:"h1",kind:"heading",locator:"h1",text:"First"},{segment_id:"a",kind:"paragraph",locator:"a",text:"a".repeat(3600)},
    {segment_id:"h2",kind:"heading",locator:"h2",text:"Second"},{segment_id:"b",kind:"paragraph",locator:"b",text:"b".repeat(3600)},
    {segment_id:"h3",kind:"heading",locator:"h3",text:"Third"},{segment_id:"c",kind:"paragraph",locator:"c",text:"Current observation."}]};
  let f=first(d),o=passageOpenUnit(d,f.state,"job",f.state.units[1].id,"en"),r=passageTool(d,o.state,o.attemptId,"read_segment",{},"en");
  let s=passageTool(d,r.state,o.attemptId,"save_method_reconstruction",reconstruct([r.result.selections[0].selectionId]),"en").state;
  s=passageTool(d,s,o.attemptId,"finish_segment",{},"en").state;o=passageOpenUnit(d,s,"job",s.units[2].id,"en");
  r=passageTool(d,o.state,o.attemptId,"read_segment",{},"en");const before=structuredClone(r.state),params=reconstruct([r.result.selections[0].selectionId],[{blockIds:["b"],detail:"Context truncated."}]);
  assert.throws(()=>passageTool(d,r.state,o.attemptId,"save_method_reconstruction",params,"en"),e=>e instanceof CorrectableToolInput&&e.details.noNewReadCredit===true&&e.details.reconstructionSaved===false);
  assert.deepEqual(r.state,before);assert.throws(()=>passageTool(d,r.state,o.attemptId,"save_method_reconstruction",{...params,coverageGaps:[{blockIds:["foreign"],detail:"Unknown."}]},"en"),e=>e instanceof ReviewError&&!(e instanceof CorrectableToolInput));
  const accepted=passageTool(d,r.state,o.attemptId,"save_method_reconstruction",{...params,coverageGaps:[],scopeLimits:["Original context was bounded."]},"en");assert.ok(accepted.state.attempts[2].reconstruction);
});
