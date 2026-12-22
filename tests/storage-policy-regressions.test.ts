import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { projectStorage, migrateStorage, storageDoctor } from '../src/core/storage.ts';
import { ModelRegistry } from '../src/core/registry.ts';
import { BenchStore } from '../src/core/bench.ts';
import { PolicyStore } from '../src/core/policy.ts';

async function fixture(t: {after:(fn:()=>Promise<void>)=>void}) {
  const root=await mkdtemp(join(tmpdir(),'synapse-validation-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const project=join(root,'project'), data=join(root,'data');
  await mkdir(project); await mkdir(data);
  return {root,loc:await projectStorage(project,data)};
}
const policyInput=()=>({area:'budget' as const,title:'Bounded',candidate:{concurrency:1},baseline:{},invariants:[],protocol:{criteria:[]},metricsExpected:[]});

test('migration accepts real hashed model registry records and preserves their IDs',async t=>{
  const {loc}=await fixture(t);
  const registry=new ModelRegistry(join(loc.legacy,'registry'));
  const original=await registry.upsertDeclared('fast/model',{agent:'plan',tier:'economy',useFor:{}});
  await registry.recordObservation(original.id,{success:true});
  assert.equal((await storageDoctor(loc)).legacy.invalid,0);
  const result=await migrateStorage(loc);
  assert.equal(result.imported,1);
  assert.equal(result.invalid,0);
  assert.deepEqual(await new ModelRegistry(join(loc.directory,'registry')).get(original.id),await registry.get(original.id));
  assert.equal((await storageDoctor(loc)).persistent.invalid,0);
});

test('migration accepts real benchmark fixtures and protocols',async t=>{
  const {loc}=await fixture(t);
  const source=new BenchStore(join(loc.legacy,'benchmarks'));
  const benchmarkFixture=await source.saveFixture({category:'simple_bug',instruction:'Return a number',expected:'42'});
  await source.buildProtocol(benchmarkFixture);
  assert.equal((await storageDoctor(loc)).legacy.invalid,0);
  const result=await migrateStorage(loc);
  assert.equal(result.imported,2);
  assert.equal(result.invalid,0);
  assert.deepEqual(await new BenchStore(join(loc.directory,'benchmarks')).list(),await source.list());
  assert.equal((await storageDoctor(loc)).persistent.invalid,0);
});

test('policy lookup rejects traversal and mismatched on-disk identity',async t=>{
  const {root}=await fixture(t);
  const outside=new PolicyStore(root);
  const original=await outside.create(policyInput());
  const directory=join(root,'policies');
  await mkdir(directory);
  const store=new PolicyStore(directory);
  await assert.rejects(store.get('../'+original.id),/Invalid policy ID/);
  await assert.rejects(store.transition('../'+original.id,'experimental'),/Invalid policy ID/);
  const alias='policy_'+randomUUID();
  await writeFile(join(directory,alias+'.json'),JSON.stringify(original));
  await assert.rejects(store.transition(alias,'experimental'),/Unknown policy/);
  assert.equal(await store.get(alias),undefined);
  assert.equal((await outside.get(original.id))?.status,'candidate');
});

test('policy creation and activation fail closed for malformed expiry dates',async t=>{
  const {root}=await fixture(t);
  const store=new PolicyStore(root);
  await assert.rejects(store.create({...policyInput(),expiresAt:'not-a-date'}),/Invalid policy expiry/);
  const policy=await store.create(policyInput());
  await store.transition(policy.id,'experimental');
  const path=join(root,policy.id+'.json');
  const persisted=JSON.parse(await readFile(path,'utf8'));
  persisted.expiresAt='not-a-date';
  await writeFile(path,JSON.stringify(persisted));
  await assert.rejects(store.transition(policy.id,'approved',{confirmedBy:'user'}),/Invalid policy expiry/);
  assert.equal((await store.get(policy.id))?.status,'experimental');
});
