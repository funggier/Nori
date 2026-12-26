// Pure presentation of observed Core status. Do not infer connectivity from
// a saved configuration or a running local process.
export function describeTunnelStatus(settings={}, {busyMessage='',connectionError='',statusError=''}={}){
  if(busyMessage)return {state:'working',text:busyMessage};
  if(statusError)return {state:'status_unknown',text:'Current tunnel status unknown: '+statusError};
  if(settings.running===true&&settings.ready===true)
    return {state:'ready',text:'Tunnel ready · control-plane health verified'+(settings.process_id?' · PID '+settings.process_id:'')};
  if(settings.connectionState==='connecting')return {state:'connecting',text:'Connecting ChatGPT-MCP Tunnel…'};
  if(settings.running===true&&settings.ready===false)
    return {state:'running_not_ready',text:'Tunnel process running, connection not ready'+(settings.readiness_reason?' · '+settings.readiness_reason:'')+(connectionError?' · '+connectionError:'')};
  if(settings.running===true)
    return {state:'running_readiness_unknown',text:'Tunnel process running · readiness not verified'+(settings.readiness_reason?' · '+settings.readiness_reason:'')+(connectionError?' · '+connectionError:'')};
  if(connectionError)return {state:'connection_error',text:'Current connection not verified: '+connectionError};
  if(settings.configured)return {state:'configured_not_running',text:'Settings saved · tunnel not running'};
  return {state:'unconfigured',text:'ChatGPT-MCP Tunnel is not configured'};
}
