// Host facts are generated on demand. No training-data dates, secrets,
 // environment-variable values, hostname or network addresses are collected.
export function runtimeEnvironment(now=new Date()){
 const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
 return {utc:now.toISOString(),local:new Intl.DateTimeFormat('en-US',{dateStyle:'full',timeStyle:'long',timeZone:zone}).format(now),
  timeZone:zone,offsetMinutes:-now.getTimezoneOffset(),platform:process.platform,architecture:process.arch};
}
export function withRuntimeEnvironment(options,now=new Date()){
 const facts=runtimeEnvironment(now);
 const guidance='Current Nori runtime environment (host clock, not model training date): '+JSON.stringify(facts)+
  '. Use this actual host date and timezone for current-date claims; distinguish the Nori host from a remote model provider or tool target. Confirm device-specific facts with tools if needed.';
 const messages=options.messages??[];
 const [system,...history]=messages;
 return {...options,messages:system?.role==='system'&&typeof system.content==='string'?
  [{...system,content:system.content+'\n\n'+guidance},...history]:[{role:'system',content:guidance},...messages]};
}
