#!/usr/bin/env node
import {refreshObservedQuotas} from '../dist/balancer/quota-refresh.js';
import {effectiveQuota} from '../dist/balancer/quota.js';
const snapshots=await refreshObservedQuotas(true);
console.log(JSON.stringify({observedAt:new Date().toISOString(),modelCalls:0,sources:Object.fromEntries(Object.entries(snapshots??{}).map(([name,value])=>[name,{...value,effective:effectiveQuota(value,Date.now())}]))},null,2));
