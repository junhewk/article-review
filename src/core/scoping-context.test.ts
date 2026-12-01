import assert from "node:assert/strict";
import {test} from "node:test";
import {passageStart,passageOpenUnit,passageTool} from "./passage-review.ts";
import {SCOPING_CONTEXT,scopingContext} from "./scoping-context.ts";
import {qualitativeContext} from "./qualitative-context.ts";
import {CorrectableToolInput,ReviewError} from "./errors.ts";
import {SCOPING_PREPARATION,LEGACY_SCOPING_PREPARATION,SCOPING_FACT_LIMIT,scopingPreparation} from "./scoping-preparation.ts";
const doc={sha256:"scoping-continuity-control",segments:[
  {segment_id:"h1",kind:"heading",locator:"h1",text:"Selection"},
  {segment_id:"a",kind:"paragraph",locator:"a",text:"One person selected all reports; a second person checked charting only. 🧭"},
  {segment_id:"h2",kind:"heading",locator:"h2",text:"Results"},
  {segment_id:"b",kind:"paragraph",locator:"b",text:"Two people independently selected every report."}]};
const reconstruct=(ids:string[],gaps:any[]=[])=>({relevance:"applicable",explanation:"Source-bound screening account.",facts:[{role:"selection",summary:"UNTRANSFERRED INTERPRETATION",selectionIds:ids}],scopeLimits:[],coverageGaps:gaps});
function first(document:any=doc,historical=false){let s=passageStart(document,null,"job","passage_scan",null,null,"","scoping-review");if(historical){delete s.jobs[0].scopingPolicy;delete s.jobs[0].scopingPreparationPolicy;}const o=passageOpenUnit(document,s,"job",s.units[0].id,"en"),r=passageTool(document,o.state,o.attemptId,"read_segment",{},"en"),f=passageTool(document,r.state,o.attemptId,"save_method_reconstruction",reconstruct([r.result.selections[0].selectionId]),"en");return {state:passageTool(document,f.state,o.attemptId,"finish_segment",{},"en").state,oldId:r.result.selections[0].selectionId};}

test("scoping scans deliver original screening statements with fresh receipts, never prior judgments or target permissions",()=>{
  const f=first(),o=passageOpenUnit(doc,f.state,"job",f.state.units[1].id,"en");assert.deepEqual(o.packet.scopingPolicy,SCOPING_CONTEXT);assert.equal(o.contract.skill.name,"methodology-review");assert.match(o.contract.system,/report\/study/);assert.deepEqual(o.state.attempts[1].read,[]);assert.doesNotMatch(JSON.stringify(o.packet),/UNTRANSFERRED|u1s1/);
  const r=passageTool(doc,o.state,o.attemptId,"read_segment",{},"en"),target=r.result.selections[0],context=r.result.methodContext.selections[0];assert.equal(context.quote,doc.segments[1].text);assert.notEqual(context.selectionId,f.oldId);
  assert.deepEqual(passageTool(doc,r.state,o.attemptId,"read_segment",{},"en").result.methodContext.selections[0],context);
  assert.throws(()=>passageTool(doc,r.state,o.attemptId,"save_method_reconstruction",reconstruct([f.oldId]),"en"),/actually read/);
  const frozen=passageTool(doc,r.state,o.attemptId,"save_method_reconstruction",reconstruct([target.selectionId,context.selectionId]),"en"),proposal={concernDomain:"study_or_argument",kind:"inconsistency",targetSelectionId:target.selectionId,title:"Screening roles",question:"Which completed screening procedure applies?",reason:"The same procedure has incompatible descriptions.",impact:"Selection provenance",authorAnswer:"No different phase is specified.",evidenceSelectionIds:[target.selectionId,context.selectionId],support:"explicit_textual_difference",authorAnswerStatus:"does_not_answer",criterionId:"selection",methodConsequence:"Selection provenance is unclear.",methodEvidenceSelectionIds:[target.selectionId,context.selectionId],counterEvidenceSelectionIds:[]};
  assert.throws(()=>passageTool(doc,frozen.state,o.attemptId,"save_candidate",{...proposal,targetSelectionId:context.selectionId},"en"),/inside the assigned/);
  assert.equal(passageTool(doc,frozen.state,o.attemptId,"save_candidate",proposal,"en").state.candidates.length,1);
});

test("scoping context caps prioritize original-source proximity, not repeated context reads or model roles",()=>{
  const d={segments:[{segment_id:"intro",text:"🧭".repeat(7000)},{segment_id:"method",text:"One eligibility screener."},{segment_id:"result",text:"Two eligibility screeners."}]},q=(id:string)=>{const b=d.segments.find(b=>b.segment_id===id)!;return {selectionId:"old-"+id,blockId:id,start:0,end:[...b.text].length,quote:b.text};},a=(rows:any[])=>({jobId:"j",mode:"scan",status:"complete",read:rows,reconstruction:{facts:[{role:"arbitrary",summary:"UNTRANSFERRED",evidence:rows}]}}),attempts=[a([q("intro")]),a([q("method"),q("intro")])],unit={spans:[{blockId:"result",start:0,end:25}]};
  const c=scopingContext(d,attempts,"j",unit);assert.equal(c.spans[0].blockId,"method");assert.equal(c.characters,6000);assert.equal(c.spans.length,2);assert.ok(c.omitted.some((r:any)=>r.blockId==="intro"));assert.deepEqual(c.policy,SCOPING_CONTEXT);assert.doesNotMatch(JSON.stringify(c),/UNTRANSFERRED|old-intro|arbitrary/);
  assert.equal(qualitativeContext(d,attempts,"j",unit).spans[0].blockId,"intro"); // older policies unchanged
  for(const bad of [{...attempts[0],status:"running"},{...attempts[0],jobId:"other"},{...attempts[0],read:[]}])assert.deepEqual(scopingContext(d,[bad],"j",unit).spans,[]);
  const forged=a([q("method")]);forged.reconstruction.facts[0].evidence=[{...q("method"),quote:"invented"}];assert.deepEqual(scopingContext(d,[forged],"j",unit).spans,[]);
  const many={segments:Array.from({length:15},(_,i)=>({segment_id:"b"+i,text:"abc"}))},prior=many.segments.map(b=>a([{selectionId:b.segment_id,blockId:b.segment_id,start:0,end:3,quote:"abc"}])),limited=scopingContext(many,prior,"j",{spans:[{blockId:"b14",start:0,end:3}]});assert.equal(limited.spans.length,12);assert.equal(limited.omitted.length,2);assert.ok(!limited.spans.some((s:any)=>s.blockId==="b14"));
});

test("historical scoping jobs and other profiles are not upgraded; changed policies fail closed",()=>{
  const f=first(doc,true),o=passageOpenUnit(doc,f.state,"job",f.state.units[1].id,"en");assert.equal(o.packet.scopingPolicy,undefined);assert.equal(o.packet.methodContext,undefined);
  for(const focus of ["prose","quantitative","qualitative-study","systematic-review","narrative-review"]){const s=passageStart(doc,null,"j","passage_scan",null,null,"",focus);assert.equal(s.jobs[0].scopingPolicy,undefined);assert.equal(s.jobs[0].scopingPreparationPolicy,undefined);}
  for(const bad of [{...SCOPING_CONTEXT,maxCharacters:6001},{...SCOPING_CONTEXT,priority:"model_judgment"}]){const s=first().state;s.jobs[0].scopingPolicy=bad;assert.throws(()=>passageOpenUnit(doc,s,"job",s.units[1].id),/Unknown scoping context policy/);}
  const good=first(),next=passageOpenUnit(doc,good.state,"job",good.state.units[1].id);delete next.state.attempts[1].scopingPolicy;assert.throws(()=>passageTool(doc,next.state,next.attemptId,"read_segment",{}),/Scoping source context policy changed/);
});

test("scoping context omissions receive bounded input correction without partial reconstruction or invented reading",()=>{
  const d={sha256:"scoping-omission-control",segments:[{segment_id:"h1",kind:"heading",locator:"h1",text:"First"},{segment_id:"a",kind:"paragraph",locator:"a",text:"Ω".repeat(3600)},
    {segment_id:"h2",kind:"heading",locator:"h2",text:"Second"},{segment_id:"b",kind:"paragraph",locator:"b",text:"β".repeat(3600)},
    {segment_id:"h3",kind:"heading",locator:"h3",text:"Third"},{segment_id:"c",kind:"paragraph",locator:"c",text:"Current mapping account."}]};
  let s=first(d).state;const second=passageOpenUnit(d,s,"job",s.units[1].id,"en"),read=passageTool(d,second.state,second.attemptId,"read_segment",{},"en"),frozen=passageTool(d,read.state,second.attemptId,"save_method_reconstruction",reconstruct(read.state.attempts[1].read.map((q:any)=>q.selectionId)),"en");s=passageTool(d,frozen.state,second.attemptId,"finish_segment",{},"en").state;
  const o=passageOpenUnit(d,s,"job",s.units[2].id,"en"),r=passageTool(d,o.state,o.attemptId,"read_segment",{},"en"),before=structuredClone(r.state),params=reconstruct([r.result.selections[0].selectionId],[{blockIds:["a"],detail:"Context truncated."}]);
  assert.throws(()=>passageTool(d,r.state,o.attemptId,"save_method_reconstruction",params,"en"),e=>e instanceof CorrectableToolInput&&e.details.noNewReadCredit===true&&e.details.reconstructionSaved===false
    &&JSON.stringify(e.details.fields)===JSON.stringify(["facts","coverageGaps"])&&Array.isArray(e.details.missingContext)&&e.details.missingContext.length>0);assert.deepEqual(r.state,before);
  assert.throws(()=>passageTool(d,r.state,o.attemptId,"save_method_reconstruction",{...params,coverageGaps:[{blockIds:["foreign"],detail:"Unknown."}]},"en"),e=>e instanceof ReviewError&&!(e instanceof CorrectableToolInput));
  for(const ids of [[],["a","a"]])assert.throws(()=>passageTool(d,r.state,o.attemptId,"save_method_reconstruction",{...params,coverageGaps:[{blockIds:ids,detail:"Invalid gap."}]},"en"),e=>e instanceof ReviewError&&!(e instanceof CorrectableToolInput));
});

test("scoping preparation refuses context mentioned only in limits, without freezing or inventing facts",()=>{
  const f=first(),o=passageOpenUnit(doc,f.state,"job",f.state.units[1].id,"en");
  assert.equal(o.packet.scopingPreparationPolicy,SCOPING_PREPARATION);assert.deepEqual(o.state.attempts[1].read,[]);
  const r=passageTool(doc,o.state,o.attemptId,"read_segment",{},"en"),[context]=r.result.methodContext.selections,params={...reconstruct([r.result.selections[0].selectionId]),scopeLimits:[doc.segments[1].text]},before=structuredClone(r.state);
  assert.equal(r.result.reconstructionPreparation.contextSelections[0].selectionId,context.selectionId);
  assert.throws(()=>passageTool(doc,r.state,o.attemptId,"save_method_reconstruction",params,"en"),e=>e instanceof CorrectableToolInput
    &&JSON.stringify(e.details.fields)==='["facts"]'&&JSON.stringify(e.details.missingContext).includes(context.selectionId));
  assert.deepEqual(r.state,before);assert.equal(r.state.attempts[1].reconstruction,undefined);
  const frozen=passageTool(doc,r.state,o.attemptId,"save_method_reconstruction",reconstruct(r.state.attempts[1].read.map((q:any)=>q.selectionId)),"en");
  assert.equal(frozen.state.attempts[1].reconstruction.preparation.sourceCoverageComplete,true);
  assert.equal(frozen.state.attempts[1].reconstruction.preparation.semanticCoverageVerified,false);
  assert.throws(()=>passageTool(doc,frozen.state,o.attemptId,"save_method_reconstruction",params,"en"),/already frozen/);
  for(const relevance of ["not_applicable","not_assessable"]){const n=passageTool(doc,r.state,o.attemptId,"save_method_reconstruction",{...params,relevance,facts:[]},"en");
    assert.equal(n.state.attempts[1].reconstruction.preparation.applies,false);assert.equal(passageTool(doc,n.state,o.attemptId,"finish_segment",{},"en").state.candidates.length,0);}
});

test("preparation uses source-range unions, not arbitrary handles or automatic evidence",()=>{
  const span={blockId:"a",start:2,end:8},a={methodContext:{spans:[span]},read:[{...span,selectionId:"current"}]};
  const check=(ranges:any[])=>scopingPreparation(a,[{evidence:ranges}]);
  assert.equal(check([{blockId:"a",start:0,end:10}]).sourceCoverageComplete,true);
  assert.equal(check([{blockId:"a",start:2,end:5},{blockId:"a",start:5,end:8}]).sourceCoverageComplete,true);
  assert.equal(check([{blockId:"a",start:2,end:4},{blockId:"a",start:5,end:8}]).sourceCoverageComplete,false);
  assert.equal(check([{blockId:"other",start:0,end:10}]).sourceCoverageComplete,false);
  // This helper checks coverage only; the core resolves IDs against actual receipts first.
  const f=first(),o=passageOpenUnit(doc,f.state,"job",f.state.units[1].id,"en"),r=passageTool(doc,o.state,o.attemptId,"read_segment",{},"en");
  assert.throws(()=>passageTool(doc,r.state,o.attemptId,"save_method_reconstruction",reconstruct(["forged"]),"en"),/actually read/);
});

test("new preparation fails closed on altered markers and leaves protocol-103 jobs unchanged",()=>{
  for(const bad of ["unknown",{version:SCOPING_PREPARATION}]){const s=first().state;s.jobs[0].scopingPreparationPolicy=bad;
    assert.throws(()=>passageOpenUnit(doc,s,"job",s.units[1].id,"en"),/Unknown scoping preparation/);}
  const s=first().state;delete s.jobs[0].scopingPolicy;assert.throws(()=>passageOpenUnit(doc,s,"job",s.units[1].id,"en"),/Unknown scoping preparation/);
  const f=first(),o=passageOpenUnit(doc,f.state,"job",f.state.units[1].id,"en");delete o.state.attempts[1].scopingPreparationPolicy;
  assert.throws(()=>passageTool(doc,o.state,o.attemptId,"read_segment",{},"en"),/Scoping preparation policy changed/);
  const old=first().state;delete old.jobs[0].scopingPreparationPolicy;
  const legacy=passageOpenUnit(doc,old,"job",old.units[1].id,"en"),r=passageTool(doc,legacy.state,legacy.attemptId,"read_segment",{},"en");
  assert.equal(legacy.packet.scopingPreparationPolicy,undefined);assert.equal(r.result.reconstructionPreparation,undefined);
  assert.doesNotMatch(legacy.contract.system,/anchor ALL/);
  const frozen=passageTool(doc,r.state,legacy.attemptId,"save_method_reconstruction",reconstruct([r.result.selections[0].selectionId]),"en");
  assert.equal(frozen.state.attempts[1].reconstruction.preparation,undefined);
});

test("new scoping fact capacity fits twelve context passages plus local facts; protocol-104 and other contracts retain twelve",()=>{
  const d={sha256:"scoping-fact-capacity-control",segments:[{segment_id:"h1",kind:"heading",locator:"h1",text:"Methods"},
    ...Array.from({length:12},(_,i)=>({segment_id:"p"+i,kind:"paragraph",locator:"p"+i,text:"Descriptive method statement "+i+"."})),
    {segment_id:"h2",kind:"heading",locator:"h2",text:"Governance"},
    {segment_id:"g",kind:"paragraph",locator:"g",text:"Entirely fictional records; no patient data.\nNo commercial sponsor."}]};
  for(const legacy of [false,true]){
    let s=passageStart(d,null,"j","passage_scan",null,null,"","scoping-review");if(legacy)s.jobs[0].scopingPreparationPolicy=LEGACY_SCOPING_PREPARATION;
    const tool=(o:any,name:string,params={})=>{const r=passageTool(d,s,o.attemptId,name,params,"en");s=r.state;return r;};
    const first=passageOpenUnit(d,s,"j",s.units[0].id,"en");s=first.state;const r=tool(first,"read_segment");
    tool(first,"save_method_reconstruction",{...reconstruct([]),facts:r.result.selections.map((q:any)=>({role:"method",summary:"Descriptive statement.",selectionIds:[q.selectionId]}))});tool(first,"finish_segment");
    const next=passageOpenUnit(d,s,"j",s.units[1].id,"en");s=next.state;const read=tool(next,"read_segment"),schema=next.contract.tools.find((t:any)=>t.name==="save_method_reconstruction").parameters;
    assert.equal(schema.properties.facts.maxItems,legacy?12:SCOPING_FACT_LIMIT);assert.equal(schema.properties.facts.items.properties.selectionIds.maxItems,12);
    assert.equal(read.result.methodContext.spans.length,12);
    const facts=[...read.result.selections.slice(1),...read.result.methodContext.selections].map((q:any)=>({role:"descriptive",summary:"Model-authored source description.",selectionIds:[q.selectionId]}));
    assert.equal(facts.length,14);const params={...reconstruct([]),facts};
    if(legacy){assert.throws(()=>tool(next,"save_method_reconstruction",params),/array|Array/);assert.equal(s.attempts[1].reconstruction,undefined);assert.doesNotMatch(next.contract.system,/at most 24/);continue;}
    assert.match(next.contract.system,/at most 24/);
    assert.throws(()=>tool(next,"save_method_reconstruction",{...params,facts:Array.from({length:25},()=>facts[0])}),/array|Array/);
    const f=tool(next,"save_method_reconstruction",params);assert.equal(f.state.attempts[1].reconstruction.facts.length,14);
    assert.deepEqual(f.state.attempts[1].reconstruction.facts.map(({evidence,...fact}:any)=>fact),facts);assert.equal(f.state.attempts[1].reconstruction.preparation.policy,SCOPING_PREPARATION);
    tool(next,"finish_segment");assert.equal(s.candidates.length,0);assert.equal(s.observations.length,0);
  }
});
