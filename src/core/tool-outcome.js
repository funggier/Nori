// Shared interpretation of observed broker results. Keep transport success
// separate from the operation and its effect; only known handler contracts
// can prove that a mutating request performed no write.
const object=value=>{
  if(typeof value==='string'){try{value=JSON.parse(value)}catch{return null}}
  return value&&typeof value==='object'&&!Array.isArray(value)?value:null;
};
// A file edit receipt can retain bounded byte digests without retaining
// source contents, paths, arguments or previews. Match is recomputed.
function fileVerification(value){
  const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/i.test(s)?s.toLowerCase():null;
  const beforeSha256=digest(value?.beforeSha256),targetSha256=digest(value?.targetSha256),observedSha256=digest(value?.observedSha256);
  if(!beforeSha256&&!targetSha256&&!observedSha256)return null;
  return {kind:'file_sha256',...(beforeSha256?{beforeSha256}:{}),...(targetSha256?{targetSha256}:{}),
    ...(observedSha256?{observedSha256}:{}),...(targetSha256&&observedSha256?{matchesTarget:targetSha256===observedSha256}:{})};
}
const managedStarts=new Set(['start_process','workspace_run_script','run_tests','run_build','run_lint','install_dependencies']);
function managedProcessRecord(result){
  let data=result?.structuredContent;
  if(!data?.session_id&&data?.started!==true){
    const text=result?.content?.find(item=>item.type==='text')?.text;
    data=typeof text==='string'&&text.length<=20000?object(text):null;
  }
  data=data?.started===true?object(data.session):data;
  return typeof data?.session_id==='string'&&/^proc-\d{1,20}-\d{1,12}$/.test(data.session_id)?data:null;
}

export function inspectToolOutcome({pluginId,toolName,execution,readOnly=false}){
  const success=execution?.success===true;
  const rawEdit=pluginId==='LocalComputer'&&['edit_file','workspace_write_script'].includes(toolName)
    ?object(execution?.result?.content?.[0]?.text):null;
  const edit=(toolName==='edit_file'&&rawEdit?.contract==='edit_file.v1'||toolName==='workspace_write_script'&&rawEdit?.contract==='workspace_file.v1')&&
    ['preview','rejected','unchanged','applied','uncertain'].includes(rawEdit.status)?rawEdit:null;
  const browserReceipt=pluginId==='WebAccess'&&toolName.startsWith('web_browser_')?object(execution?.result?.structuredContent):null;
  const browserRejected=!success&&browserReceipt?.contract==='nori.browser-dispatch.v1'&&browserReceipt.toolName===toolName&&browserReceipt.status==='blocked'&&browserReceipt.dispatched===false&&['BROWSER_CONTROL_BLOCKED','BROWSER_PERMISSION_BLOCKED'].includes(browserReceipt.code);
  const unityReceipt=pluginId==='CreativeApps'&&['creative_unity_editor_install_bridge','creative_unity_editor_refresh','creative_unity_editor_status','creative_unity_editor_recover_startup','creative_unity_editor_open'].includes(toolName)?object(execution?.result?.structuredContent):null;
  const unity=unityReceipt?.contract==='nori.unity-editor.v1'?unityReceipt:null;
  const unityRejected=!success&&unity?.dispatched===false&&['invalid_project','invalid_arguments','bridge_conflict','not_installed','waiting_for_editor','editor_offline','compiling','updating','playing','request_pending','requested','refreshing','awaiting_domain_reload','safe_mode_dialog','admin_privileges_dialog','scene_backup_dialog','safe_mode_editor','unknown_dialog','editor_identity_ambiguous','startup_observation_changed','startup_action_unavailable','no_matching_editor','startup_editor_observed','startup_probe_unavailable','standard_desktop_unavailable','editor_already_running','unsupported_platform'].includes(unity.status);
  const startupRunning=success&&['safe_mode_enter_requested','standard_user_restart_requested','scene_backups_keep_requested','editor_launch_requested'].includes(unity?.status)&&unity.dispatched===true;
  const unityRunning=startupRunning||success&&unity?.requestId&&['requested','refreshing','compiling','awaiting_domain_reload'].includes(unity.status);
  const unityFailed=success&&toolName==='creative_unity_editor_status'&&['compile_error','refresh_error','interrupted'].includes(unity?.status);
  const kritaReceipt=pluginId==='CreativeApps'&&toolName.startsWith('creative_krita_')?object(execution?.result?.structuredContent):null;
  const krita=kritaReceipt?.contract==='nori.krita-job.v1'?kritaReceipt:null;
  const kritaRejected=!success&&krita?.status==='rejected'&&krita.dispatched===false;
  const kritaJobId=typeof krita?.jobId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(krita.jobId)?krita.jobId:null;
  const kritaRunning=success&&!!kritaJobId&&['requested','rendering','exporting','publishing'].includes(krita.status);
  const kritaFailed=success&&toolName==='creative_krita_job_status'&&['failed','interrupted','uncertain'].includes(krita?.status);
  const rejected=!success&&edit?.status==='rejected'&&edit.writeAttempted===false||browserRejected||unityRejected||kritaRejected;
  const noWriteSuccess=success&&['preview','unchanged'].includes(edit?.status)&&edit.writeAttempted===false;
  const processRecord=success&&pluginId==='LocalComputer'&&(managedStarts.has(toolName)||toolName==='session_status')
    ?managedProcessRecord(execution.result):null;
  const operation=edit?.status??(unityRejected||browserRejected||kritaRejected?'rejected':unityRunning||kritaRunning?'running':processRecord?.session_id
    ?processRecord.completed===true?'completed':processRecord.running===true?'running':'unknown':null);
  const journalState=success&&!noWriteSuccess?'succeeded':readOnly||rejected||noWriteSuccess?'blocked':'uncertain';
  // blocked is the legacy journal's no-effect settlement, not a claim that
  // a successful preview was denied. Preserve its observed operation separately.
  const writeReceipt=pluginId==='LocalComputer'&&toolName==='write_file'&&execution?.result?.structuredContent?.contract==='nori.document-write.v1'?execution.result.structuredContent:null;
  const verifiedWrite=success&&fileVerification(writeReceipt)?.matchesTarget===true;
  const effectState=readOnly||rejected?'none':noWriteSuccess?edit.status:
    !success?'unknown':edit?.status==='applied'&&edit.writeAttempted===true||verifiedWrite?'applied':'reported_success';
  const executionState=unityFailed||kritaFailed?'failed':unityRunning||kritaRunning?'running':processRecord?.running===true?'running':
    processRecord?.completed===true&&Number.isSafeInteger(processRecord.exit_code)?
      processRecord.exit_code===0?'completed':'failed':success?'completed':rejected?'rejected':'failed';

  const verification=edit?fileVerification(edit):writeReceipt?fileVerification(writeReceipt):null;
  // Preserve only bounded diagnostic identity, never raw connector error text.
  // The bundled MCP SDK reports input validation with this precise prefix.
  // A report is diagnostic evidence, not proof of no effect from an arbitrary
  // connector; only the typed edit receipt settles an attempted mutation.
  const errorText=execution?.result?.content?.find(item=>item?.type==='text')?.text;
  const reportedInputError=pluginId==='LocalComputer'&&execution?.result?.isError===true&&
    typeof errorText==='string'&&[
      'Input validation error: Invalid arguments for tool '+toolName+':',
      'MCP error -32602: Input validation error: Invalid arguments for tool '+toolName+':'
    ].some(prefix=>errorText.startsWith(prefix));
  const blockerKind=execution?.blocker?.kind;
  const reasonCode=kritaRejected&&typeof krita.code==='string'&&/^[A-Z0-9_]{1,80}$/.test(krita.code)?'KRITA_'+krita.code:unityRejected?'UNITY_EDITOR_'+unity.status.toUpperCase():browserRejected?browserReceipt.code:typeof edit?.code==='string'&&/^[A-Z0-9_]{1,80}$/.test(edit.code)?edit.code:
    success?null:pluginId==='CreativeApps'&&execution?.downstreamError===true?'DOWNSTREAM_REPORTED_ERROR':reportedInputError?'MCP_INPUT_VALIDATION_REPORTED':
      pluginId==='LocalComputer'&&typeof blockerKind==='string'&&/^[a-z_]{1,40}$/.test(blockerKind)
        ?'LOCAL_'+blockerKind.toUpperCase():
        execution?.result?.isError===true?'TOOL_REPORTED_ERROR':null;
  const outcome={contract:'nori.operation-outcome.v1',success,readOnly:readOnly===true,
    status:success?'success':rejected?'blocked':'tool_error',journalState,effectState,executionState,
    ...(operation?{operation}:{}),...(verification?{verification}:{}),
    ...(processRecord?{sessionId:processRecord.session_id,
      ...(processRecord.completed===true&&Number.isSafeInteger(processRecord.exit_code)?{exitCode:processRecord.exit_code}:{}),
      ...(operation!=='completed'?{observeWith:'session_status'}:{})}:{}),
    ...(unity&&typeof unity.requestId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(unity.requestId)?{unityRequestId:unity.requestId,...(unityRunning?{observeWith:'creative_unity_editor_status'}:{})}:{}),
    ...(startupRunning?{observeWith:'creative_unity_editor_status'}:{}),
    ...(kritaJobId?{kritaJobId,...(kritaRunning?{observeWith:'creative_krita_job_status'}:{})}:{}),
    ...(reasonCode?{reasonCode}:{})};
  return {outcome,edit,processRecord,rejected};
}
// Lifecycle keeps only the bounded semantic outcome, not tool payloads or
// arguments. This data is generated by Core, never interpreted as permission.
export function storedToolOutcome(value){
  if(value?.contract!=='nori.operation-outcome.v1'||
    !['success','blocked','tool_error'].includes(value.status)||
    !['succeeded','blocked','uncertain'].includes(value.journalState)||
    !['none','preview','unchanged','applied','reported_success','unknown'].includes(value.effectState)||
    !['running','completed','failed','rejected'].includes(value.executionState))return null;
  const verification=value.verification?.kind==='file_sha256'?fileVerification(value.verification):null;
  return {contract:value.contract,success:value.success===true,readOnly:value.readOnly===true,
    status:value.status,journalState:value.journalState,effectState:value.effectState,executionState:value.executionState,
    ...(['preview','rejected','unchanged','applied','uncertain','completed','running','unknown'].includes(value.operation)?{operation:value.operation}:{}),
    ...(typeof value.reasonCode==='string'&&/^[A-Z0-9_]{1,80}$/.test(value.reasonCode)?{reasonCode:value.reasonCode}:{}),
    ...(typeof value.sessionId==='string'&&/^proc-\d{1,20}-\d{1,12}$/.test(value.sessionId)?{sessionId:value.sessionId}:{}),
    ...(typeof value.unityRequestId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.unityRequestId)?{unityRequestId:value.unityRequestId,...(value.observeWith==='creative_unity_editor_status'?{observeWith:value.observeWith}:{})}:{}),
    ...(['creative_unity_editor_status','creative_krita_job_status'].includes(value.observeWith)&&value.executionState==='running'?{observeWith:value.observeWith}:{}),
    ...(typeof value.kritaJobId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.kritaJobId)?{kritaJobId:value.kritaJobId}:{}),
    ...(Number.isSafeInteger(value.exitCode)?{exitCode:value.exitCode}:{}),...(verification?{verification}:{})};
}
