// Configurable model-work timers have a common meaning: zero disables only
// that timer. An absent or invalid value uses the documented default.
// Positive values retain the existing service-specific bounds.
export function configuredTimeoutMs(value,{defaultMs=0,minMs=30000,maxMs=2147483647}={}){
 if(value===undefined||value===null||String(value).trim()==='')return defaultMs;
 const parsed=Number(value);
 if(!Number.isFinite(parsed)||parsed<0)return defaultMs;
 if(parsed===0)return 0;
 return Math.min(maxMs,Math.max(minMs,Math.floor(parsed)));
}
