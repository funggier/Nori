import crypto from 'node:crypto';
import {safeExcerpt} from './structured.js';

export const strategyMethods=['diagnosis','research','experiment','decomposition','tool_development','first_principles','analogy','abduction','combination','induction','deduction'];
export const strategyFields={
 method:{type:'string',enum:strategyMethods},
 reason:{type:'string',maxLength:240},
 experiment:{type:'string',maxLength:360}
};
// A new approach is a proposed experiment, not proof of progress. Reject
// empty/sensitive requests and cosmetic repetition, independent of round count.
export function normalizeStrategy(value){
 if(!value||!strategyMethods.includes(value.method)||typeof value.reason!=='string'||value.reason.length>240||typeof value.experiment!=='string'||value.experiment.length>360)return null;
 const reason=safeExcerpt(value.reason,240),experiment=safeExcerpt(value.experiment,360);
 if(!reason||!experiment)return null;
 const canonical=experiment.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu,'').trim();
 if(!canonical)return null;
 return {method:value.method,reason,experiment,key:crypto.createHash('sha256').update(canonical).digest('hex')};
}
