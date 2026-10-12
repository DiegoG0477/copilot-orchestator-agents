import test from 'node:test';
import assert from 'node:assert/strict';
import {isolateCatalogDiscovery} from '../dist/copilot-runtime.js';
function runtime(){return {starts:0,stops:0,forces:0,lists:0,async forceStop(){this.forces++;},async start(){this.starts++;this.rpc={models:{list:async()=>{this.lists++;return {models:[]};}}};},async stop(){this.stops++;return [];}};}
test('catalog metadata never touches execution runtime, starts lazily once, and closes with client',async()=>{
 const execution=runtime(),catalog=runtime();isolateCatalogDiscovery(execution,catalog);
 await execution.start();assert.equal(catalog.starts,0);
 await Promise.all([execution.rpc.models.list({}),execution.rpc.models.list({})]);
 assert.equal(execution.lists,0);assert.equal(catalog.lists,2);assert.equal(catalog.starts,1);
 await execution.stop();assert.equal(execution.stops,1);assert.equal(catalog.stops,1);
 await execution.start();await execution.rpc.models.list({});assert.equal(catalog.starts,2);assert.equal(execution.lists,0);await execution.stop();
});
test('unused catalog has no subprocess and failed metadata startup can retry',async()=>{
 const execution=runtime(),catalog=runtime();const start=catalog.start.bind(catalog);let fail=true;
 catalog.start=async()=>{if(fail){fail=false;throw Error('fixture startup');}return start();};
 isolateCatalogDiscovery(execution,catalog);await execution.start();
 await assert.rejects(execution.rpc.models.list({}),/fixture startup/);
 await execution.rpc.models.list({});assert.equal(execution.lists,0);await execution.stop();
 const unused=runtime(),metadata=runtime();isolateCatalogDiscovery(unused,metadata);await unused.start();await unused.stop();assert.equal(metadata.stops,0);
});

test('forced shutdown owns discovery process even after a failed start',async()=>{
 const execution=runtime(),catalog=runtime();catalog.start=async()=>{throw Error('partial start');};isolateCatalogDiscovery(execution,catalog);await execution.start();await assert.rejects(execution.rpc.models.list({}));await execution.forceStop();assert.equal(execution.forces,1);assert.equal(catalog.forces,1);
});
