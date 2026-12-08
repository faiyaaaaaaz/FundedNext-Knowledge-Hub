import assert from 'node:assert/strict';
import { planQuestions } from '../lib/directAnswer.mjs';
const ok = await planQuestions({ question: 'x', product: 'cfd', modelLabel: 'all CFD models', modelNames: ['Stellar 2-Step'], complete: async () => ({ content: '```json\n{"parts":[{"question":"What are the scale-up requirements?","queries":["Does FundedNext offer a Scale-Up plan?","Stellar 2-Step Scale-Up"]},{"question":"hi","queries":[]}]}\n```' }) });
assert.equal(ok.length, 1); assert.equal(ok[0].queries.length, 2);
assert.equal(await planQuestions({ question: 'x', product: 'cfd', modelLabel: 'm', complete: async () => ({ content: 'nonsense' }) }), null);
assert.equal(await planQuestions({ question: 'x', product: 'cfd', modelLabel: 'm', complete: async () => { throw new Error('t'); } }), null);
console.log('planner regression: passed');
