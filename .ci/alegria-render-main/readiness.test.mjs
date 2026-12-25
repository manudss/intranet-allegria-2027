import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRenderReadiness, RENDER_MAIN_FIXTURE_DB, RENDER_TEST_PURPOSE } from '../../apps/api/src/app/config/render-main-release.ts';
const source='a'.repeat(40), marker=`sha256:${'b'.repeat(64)}`;
const row={db:RENDER_MAIN_FIXTURE_DB,purpose:RENDER_TEST_PURPOSE,source,marker,state:'seed-complete',branch:null,endpoint:null};
const proof={built:source,expectedSource:source,expectedMarker:marker,expectedDb:row.db,expectedBranch:'',expectedEndpoint:'',rows:[row]};
test('positive readiness emits only the bound source and seed marker',()=>{
  assert.deepEqual(checkRenderReadiness(proof),{revision:source,seedMarker:marker});
});
test('no readiness for stale image, different database/generation, missing marker or partial seed',()=>{
  for (const x of [
    {built:'c'.repeat(40)}, {expectedSource:'c'.repeat(40)}, {expectedDb:'neondb'}, {expectedMarker:`sha256:${'d'.repeat(64)}`},
    {rows:[]}, {rows:[row,row]}, {rows:[{...row, db:'neondb'}]}, {rows:[{...row, marker:'not-a-digest'}]},
    {rows:[{...row,source:'c'.repeat(40)}]}, {rows:[{...row,state:'migrated'}]}, {rows:[{...row,branch:'br-unexpected'}]},
  ]) assert.throws(()=>checkRenderReadiness({...proof,...x}), /not ready/);
});
