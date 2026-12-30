import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Synapse } from '../src/core/orchestrator.ts';
import { FileStore } from '../src/core/store.ts';
import { parseTurn } from '../src/core/debate.ts';
import { registerTools, type ToolDef } from '../src/opencode/tools.ts';
import { OpenCodeAdapter, type SessionApi } from '../src/opencode/adapter.ts';
import { ExperimentStore } from '../src/core/experiments.ts';
import { CostLedger } from '../src/core/ledger.ts';
import { SessionTimeoutError, type AgentContext } from '../src/core/types.ts';

const opening=JSON.stringify({arguments:['A evidence 1','A evidence 2','A evidence 3'],rebuttals:[]});
const counter=JSON.stringify({arguments:['B evidence'],rebuttals:['A1','A2','A3'].map(target=>({target,text:'Counter '+target}))});
const reply=JSON.stringify({arguments:[],rebuttals:[{target:'B1',text:'Concede the limitation'}]});
const specs=['a','b'].map(id=>({id,title:id,instruction:'Compare options',role:id,review:true,maxAttempts:1}));
async function fixture(t:{after:(fn:()=>Promise<void>)=>void}, respond:(ctx:AgentContext,index:number)=>Promise<string>=async(_c,i)=>[opening,counter,reply][i]) {
  const dir=await mkdtemp(join(tmpdir(),'synapse-debate-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new FileStore(dir), contexts:AgentContext[]=[];
  const engine=new Synapse(store,{execute:async ctx=>{if(ctx.purpose==='debate'){contexts.push(ctx);ctx.onSession?.(`d${contexts.length}`);return {text:await respond(ctx,contexts.length-1),sessionID:`d${contexts.length}`};}return {text:`original-${ctx.task.id}`,sessionID:`w-${ctx.task.id}`};},review:async()=>({approved:true,reason:'checked'})});
  const planned=await engine.plan('Compare approaches',specs,2,6);const run=await engine.run(planned.id);
  return {dir,store,engine,contexts,run};
}

test('no automatic debate; explicit A/B/A protocol, durable arbitration and original reviews preserved',async t=>{
  const {engine,store,run,contexts}=await fixture(t);
  assert.equal(run.debates,undefined);assert.equal(contexts.length,0);
  const d=await engine.debate(run.id,'a','b','Which approach is correct?',true);
  assert.equal(d.status,'awaiting_decision');assert.equal(d.sessionsAttempted,3);assert.deepEqual(d.turns.map(x=>[x.phase,x.taskId]),[['opening','a'],['counter','b'],['reply','a']]);
  assert.deepEqual(d.attempts?.map(x=>[x.phase,x.status,x.sessionID]),[['opening','accepted','d1'],['counter','accepted','d2'],['reply','accepted','d3']]);
  assert.equal(d.participants[0].resultSha256,createHash('sha256').update('original-a').digest('hex'));
  assert.match(contexts[1].task.instruction,/A evidence 1/);assert.match(contexts[2].task.instruction,/B evidence/);assert.match(contexts[0].task.instruction,/untrusted evidence/);
  assert.equal(engine.resourceStatus().reserved,0);
  await assert.rejects(engine.debateDecision(run.id,d.id,'a',['B1'],'wrong side','coord'),/reference/);
  await assert.rejects(engine.debateDecision(run.id,d.id,'a',['A9'],'invented','coord'),/reference/);
  const saved=await engine.debateDecision(run.id,d.id,'synthesis',['A1','B1'],'Combine both verified points','coord');
  assert.equal(saved.status,'decided');assert.equal(saved.decision?.rationale,'Combine both verified points');
  const persisted=await new FileStore(store.directory).read(run.id);assert.deepEqual(persisted.debates?.[0],saved);assert.deepEqual(persisted.tasks,run.tasks);assert.equal(persisted.status,run.status);
  await assert.rejects(engine.debateDecision(run.id,d.id,'b',['B1'],'overwrite','coord'),/not awaiting/);
  await assert.rejects(engine.debate(run.id,'b','a','Which approach is correct?',true),/already/);assert.equal(contexts.length,3);
});
test('bounds are enforced, not silently truncated; all opposing arguments must be answered exactly once',()=>{
  assert.throws(()=>parseTurn(JSON.stringify({arguments:['a','b','c','d'],rebuttals:[]}),'opening',[]),/Invalid debate/);
  assert.throws(()=>parseTurn(JSON.stringify({arguments:['a'.repeat(1201)],rebuttals:[]}),'opening',[]));
  assert.throws(()=>parseTurn(JSON.stringify({arguments:['a'],rebuttals:[{target:'A1',text:'x'},{target:'A1',text:'y'}]}),'counter',['A1','A2']));
  assert.throws(()=>parseTurn(JSON.stringify({arguments:['a'],rebuttals:[{target:'A9',text:'x'}]}),'counter',['A1']));
  assert.throws(()=>parseTurn(JSON.stringify({arguments:['new'],rebuttals:[{target:'B1',text:'x'}]}),'reply',['B1']));
  assert.throws(()=>parseTurn('```json\n'+opening+'\n```','opening',[]));
  assert.throws(()=>parseTurn(JSON.stringify({arguments:['a'],rebuttals:[],extra:true}),'opening',[]));
  assert.equal(parseTurn(opening,'opening',[]).arguments.length,3);
});
test('authorization, distinct tasks, valid finished results required before any extra session',async t=>{
  const {engine,run,contexts}=await fixture(t);
  await assert.rejects(engine.debate(run.id,'a','b','issue',false),/authorization/);
  await assert.rejects(engine.debate(run.id,'a','a','issue',true),/distinct/);
  await assert.rejects(engine.debate(run.id,'a','missing','issue',true),/completed results/);
  const planned=await engine.plan('not yet run',specs);await assert.rejects(engine.debate(planned.id,'a','b','issue',true),/finished graph/);
  assert.equal(contexts.length,0);assert.equal(engine.resourceStatus().reserved,0);
});
test('malformed second turn preserves first, never retries or allows a decision',async t=>{
  const {engine,run,contexts,store}=await fixture(t,async(_c,i)=>i===0?opening:'invalid');
  const d=await engine.debate(run.id,'a','b','issue',true);
  assert.equal(d.status,'failed');assert.equal(d.failure,'invalid_response');assert.equal(d.turns.length,1);assert.equal(contexts.length,2);
  assert.deepEqual(d.attempts?.map(x=>[x.status,x.sessionID]),[['accepted','d1'],['failed','d2']]);
  assert.deepEqual((await store.read(run.id)).debates?.[0].attempts,d.attempts);
  assert.deepEqual((await store.read(run.id)).tasks,run.tasks);assert.equal(engine.resourceStatus().reserved,0);
  await assert.rejects(engine.debateDecision(run.id,d.id,'a',['A1'],'unsupported','coord'),/not awaiting/);
});
test('timeout stops immediately; no retry or invented verdict',async t=>{
  const {engine,run,contexts}=await fixture(t,async()=>{throw new SessionTimeoutError('remote interruption not proven');});
  const d=await engine.debate(run.id,'a','b','timeout',true);assert.equal(d.status,'failed');assert.equal(d.failure,'session_error');assert.equal(contexts.length,1);assert.equal(engine.resourceStatus().reserved,0);
  assert.deepEqual(d.attempts?.map(x=>[x.status,x.sessionID]),[['failed','d1']]);
});
test('cancellation and concurrent admission are bounded',async t=>{
  const controller=new AbortController();let entered!:()=>void,release!:()=>void;
  const start=new Promise<void>(r=>entered=r), gate=new Promise<void>(r=>release=r);
  const {engine,run,contexts}=await fixture(t,async()=>{entered();await gate;return opening;});
  const pending=engine.debate(run.id,'a','b','issue',true,controller.signal);await start;
  assert.equal(engine.resourceStatus().reserved,1);
  await assert.rejects(engine.debate(run.id,'a','b','parallel',true),/Lock busy/);
  controller.abort();release();const d=await pending;assert.equal(d.status,'cancelled');assert.equal(d.turns.length,0);assert.equal(contexts.length,1);assert.equal(engine.resourceStatus().reserved,0);
  assert.deepEqual(d.attempts?.map(x=>[x.status,x.sessionID]),[['cancelled','d1']]);
});
test('coordinator-only tools, history and unresolved decision',async t=>{
  const {engine,run}=await fixture(t);const defs=new Map<string,ToolDef>();
  await registerTools({transform:async fn=>fn({namespace:()=>{},add:d=>{defs.set(d.name,d);}})},engine,undefined,undefined,id=>id==='restricted');
  const ctx={sessionID:'restricted',signal:new AbortController().signal};
  for(const name of ['debate','debate_decide','debate_history','debate_candidates','debate_close_interrupted']) await assert.rejects(defs.get(name)!.execute({},ctx),/coordinator-only/);
  const coordinator={...ctx,sessionID:'coord'};const d=JSON.parse((await defs.get('debate')!.execute({runId:run.id,taskA:'a',taskB:'b',issue:'issue',authorized:true},coordinator)).content);
  const resolved=JSON.parse((await defs.get('debate_decide')!.execute({runId:run.id,debateId:d.id,outcome:'unresolved',retainedArguments:[],rationale:'Need actual tests'},coordinator)).content);assert.equal(resolved.decision.outcome,'unresolved');
  const detail=JSON.parse((await defs.get('debate_history')!.execute({runId:run.id,debateId:d.id},coordinator)).content);assert.deepEqual(detail,resolved);
});
test('OpenCode adapter uses restricted debate prompt and accounts for debate separately',async t=>{
  const {dir,run}=await fixture(t);const ledger=new CostLedger(dir);let prompt='',denied:string[]=[];
  const api:SessionApi={create:async()=>({id:'debate-session'}),switchAgent:async()=>{},update:async x=>{denied=x.permissions.map(p=>p.action);},prompt:async x=>{prompt=x.text;},wait:async()=>{},context:async()=>[{role:'assistant',text:opening}],interrupt:async()=>{}};
  const adapter=new OpenCodeAdapter(api,undefined,undefined,ledger);
  await adapter.execute({runId:run.id,objective:'advisory',task:{...run.tasks[0],instruction:'dedicated prompt',status:'running'},dependencies:[],messages:[],signal:new AbortController().signal,purpose:'debate'});
  assert.equal(prompt,'dedicated prompt');assert.equal(adapter.isRestricted('debate-session'),true);assert.ok(denied.includes('edit')&&denied.includes('shell')&&denied.includes('opencode_api')&&denied.includes('subagent'));
  const cost=await ledger.summary('',run.id);assert.equal(cost.byRole.debate.sessions,1);assert.equal(cost.byRole.worker.sessions,0);
});

test('registered concurrency experiments refuse additional debate sessions',async t=>{
  const {engine,store,contexts}=await fixture(t);
  const a=await engine.plan('Controlled fixture',specs,1);const b=await engine.plan('Controlled fixture',specs,2);
  await new ExperimentStore(store).register([{baselineRunId:a.id,candidateRunId:b.id}],[{taskId:'a',text:'original-a'},{taskId:'b',text:'original-b'}],'mock');
  await engine.run(a.id);await assert.rejects(engine.debate(a.id,'a','b','issue',true),/registered experiment/);
  assert.equal((await store.read(a.id)).debates,undefined);assert.equal(contexts.length,0);assert.equal(engine.resourceStatus().reserved,0);
});

test('candidate discovery uses current-attempt explicit peer challenges only and never spends sessions',async t=>{
  const {engine,run,store,contexts}=await fixture(t);
  await store.update(run.id,r=>{
    const base={at:new Date().toISOString(),runId:r.id,from:'a',to:'b',type:'challenge' as const,body:'Concrete contradiction',senderAttempt:1};
    r.messages.push({...base,id:'valid'},{...base,id:'stale',senderAttempt:0},{...base,id:'expired',expiresAt:'2000-01-01T00:00:00Z'},{...base,id:'note',type:'note'},{...base,id:'broadcast',to:'all'});
  });
  const candidates=await engine.debateCandidates(run.id);
  assert.deepEqual(candidates,[{taskA:'a',taskB:'b',messageIds:['valid'],challenges:['Concrete contradiction']}]);assert.equal(contexts.length,0);
  await engine.debate(run.id,'a','b','Concrete contradiction',true);
  assert.deepEqual(await engine.debateCandidates(run.id),[]);
});
test('interrupted debate can be closed without additional calls; live lock is never stolen',async t=>{
  const {engine,run,store,contexts}=await fixture(t);
  const d=await engine.debate(run.id,'a','b','interrupt test',true);
  await store.update(run.id,r=>{const interrupted=r.debates![0];interrupted.status='running';interrupted.attempts!.at(-1)!.status='running';});
  const unlock=await store.lockExecution(run.id);
  try {await assert.rejects(engine.closeInterruptedDebate(run.id,d.id),/Lock busy/);}finally{await unlock();}
  const closed=await engine.closeInterruptedDebate(run.id,d.id);
  assert.equal(closed.status,'failed');assert.equal(closed.failure,'interrupted');assert.deepEqual(closed.turns,d.turns);assert.equal(contexts.length,3);
  assert.equal(closed.attempts?.at(-1)?.status,'interrupted');
  await assert.rejects(engine.closeInterruptedDebate(run.id,d.id),/Only an interrupted/);
});
test('duplicate arguments differing only in case or whitespace are refused',()=>{
  assert.throws(()=>parseTurn(JSON.stringify({arguments:[' Same ','same'],rebuttals:[]}),'opening',[]),/Invalid debate/);
});

test('execute exposes explicit challenges to the coordinator without automatic sessions',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'synapse-debate-workflow-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new FileStore(dir);let extra=0;
  const engine=new Synapse(store,{execute:async ctx=>{
    if(ctx.purpose==='debate')extra++;
    if(ctx.task.id==='a')await engine.send(ctx.runId,'a','b','challenge','These designs disagree on durability',ctx.task.attempts);
    return {text:'result '+ctx.task.id};
  },review:async()=>({approved:true,reason:'checked'})});
  const defs=new Map<string,ToolDef>();await registerTools({transform:async fn=>fn({namespace:()=>{},add:d=>{defs.set(d.name,d);}})},engine);
  const plan=await engine.plan('Compare approaches',specs,1);
  const ctx={sessionID:'coordinator',signal:new AbortController().signal};
  const answer=JSON.parse((await defs.get('execute')!.execute({runId:plan.id},ctx)).content);
  assert.equal(answer.status,'completed');assert.equal(answer.debateCandidates.length,1);assert.deepEqual(answer.debateCandidates[0].challenges,['These designs disagree on durability']);assert.equal(extra,0);
  const detail=JSON.parse((await defs.get('debate_candidates')!.execute({runId:plan.id},ctx)).content);
  assert.deepEqual(detail,answer.debateCandidates);
});

test('late challenge to completed dependency remains a candidate without a delivery contract',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'synapse-late-challenge-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=new FileStore(dir);let extra=0;
  const engine=new Synapse(store,{execute:async ctx=>{
    if(ctx.purpose==='debate')extra++;
    if(ctx.task.id==='b')await engine.send(ctx.runId,'b','a','challenge','Different durability guarantee',ctx.task.attempts);
    return {text:'result '+ctx.task.id,channel:'submit'};
  },review:async()=>({approved:true,reason:'checked'})});
  const run=await engine.plan('Compare approaches',[
    {id:'a',title:'A',instruction:'first',contract:{requireSubmit:true}},
    {id:'b',title:'B',instruction:'challenge A',dependsOn:['a'],contract:{requireSubmit:true}},
  ],1);
  const completed=await engine.run(run.id);
  assert.equal(completed.status,'completed');
  assert.equal(completed.messages[0].recipientStatusAtSend,'completed');
  assert.ok(completed.events.some(e=>e.type==='team.message_late'));
  assert.equal((await engine.debateCandidates(run.id)).length,1);
  assert.deepEqual(completed.tasks[1].contractEvidence?.sentTo,[]);
  assert.equal(extra,0);
});

test('debate prompts provide valid phase-specific JSON examples, especially empty final arguments',async t=>{
  const {engine,run,contexts}=await fixture(t);
  await engine.debate(run.id,'a','b','Prompt shape',true);
  const expected=[[],['A1','A2','A3'],['B1']];
  for(const [i,phase] of (['opening','counter','reply'] as const).entries()){
    const instruction=contexts[i].task.instruction;
    const example=instruction.split('through synapse_submit): ')[1].split('. Both keys required.')[0];
    const parsed=parseTurn(example,phase,expected[i]);
    assert.deepEqual(parsed.rebuttals.map(r=>r.target),expected[i]);
    assert.equal(parsed.arguments.length,phase==='reply'?0:1);
  }
  assert.match(contexts[2].task.instruction,/arguments array MUST be empty/);
});
