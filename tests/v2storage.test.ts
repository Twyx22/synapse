import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PolicyStore } from '../src/core/policy.ts';
import { ModelRegistry } from '../src/core/registry.ts';
import { SemanticMemory } from '../src/core/memoryv2.ts';
import { BenchStore } from '../src/core/bench.ts';

test('v2 stores await fresh directory creation and recreate removed directories before writes', async t => {
  const root=await mkdtemp(join(tmpdir(),'synapse-v2storage-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const paths=['policies','registry','memory','bench'].map(name=>join(root,'nested',name));
  const policy=new PolicyStore(paths[0]), registry=new ModelRegistry(paths[1]);
  const memory=new SemanticMemory(paths[2]), bench=new BenchStore(paths[3]);
  const save=async()=>Promise.all([
    policy.create({area:'budget',title:'Bounded',candidate:{concurrency:1},baseline:{},invariants:[],protocol:{criteria:[]},metricsExpected:[]}),
    registry.upsertDeclared('fast',{agent:'plan',tier:'economy',useFor:{}}),
    memory.save({topic:'Fixture',payload:'Verified evidence',kind:'note',confidence:'declared'}),
    bench.saveFixture({category:'simple_bug',instruction:'Return a number',expected:'42'}),
  ]);
  await save();
  for(const path of paths) await rm(path,{recursive:true,force:true});
  const [p,r,m,b]=await save();
  assert.equal((await policy.get(p.id))?.id,p.id);
  assert.equal((await registry.get(r.id))?.id,r.id);
  assert.equal((await memory.search('Fixture')).hits[0]?.id,m.id);
  assert.equal((await bench.list())[0]?.id,b.id);
  for(const path of paths) assert.ok((await readdir(path)).every(name=>name.endsWith('.json') || (path===paths[1] && name==='.locks')));
  assert.deepEqual(await readdir(join(paths[1],'.locks')),[]);
});
