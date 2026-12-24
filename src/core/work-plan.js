const fail=message=>Object.assign(new Error(message),{status:400});

export function planStages(titles,dependencies){
 if(!Array.isArray(titles)||titles.length<2||titles.length>8)
  throw fail('A work plan needs two to eight stages');
 if(dependencies!==undefined&&(!Array.isArray(dependencies)||dependencies.length!==titles.length))
  throw fail('Provide one dependency list per stage');
 return titles.map((title,index)=>{
  const id=index+1;
  const dependsOn=dependencies===undefined?(index?[index]:[]):dependencies[index];
  if(!Array.isArray(dependsOn)||new Set(dependsOn).size!==dependsOn.length||
    dependsOn.some(value=>!Number.isInteger(value)||value<1||value>=id))
   throw fail('Stage dependencies must refer to distinct earlier stage numbers');
  return {id,title,dependsOn,status:'pending'};
 });
}

export function stageDependencies(stage){
 return stage.dependsOn??(stage.id>1?[stage.id-1]:[]);
}

export function readyWorkStages(workflow){
 if(!workflow)return [];
 const settled=new Set(workflow.stages.filter(stage=>stage.status==='checkpointed').map(stage=>stage.id));
 return workflow.stages.filter(stage=>stage.status==='pending'&&stageDependencies(stage).every(id=>settled.has(id)));
}

export function reopenWorkStages(workflow,stageId){
 const invalidated=new Set([stageId]);
 for(const stage of workflow.stages){
  if(stageDependencies(stage).some(id=>invalidated.has(id)))invalidated.add(stage.id);
  if(!invalidated.has(stage.id))continue;
  stage.status='pending';
  delete stage.summary;
  delete stage.actionIds;
  delete stage.checkpointedAt;
 }
}

export function chatWorkProgress(task){
 if(!task)return null;
 const workflow=task.workflow;
 const unresolved=task.actions.find(action=>['uncertain','dispatching'].includes(action.status));
 const stages=workflow?.stages??(task.steps||[]).map(step=>({id:step.id,title:step.title,status:step.status,dependsOn:[]}));
 return {taskId:task.id,revision:task.revision,goal:task.goal,status:task.status,
  stages:stages.map(stage=>({id:stage.id,title:stage.title,status:stage.status,
   dependsOn:stageDependencies(stage),...(stage.summary?{summary:stage.summary}:{})})),
  readyStageIds:unresolved?[]:workflow?readyWorkStages(workflow).map(stage=>stage.id):
   stages.filter(stage=>['pending','in_progress'].includes(stage.status)).map(stage=>stage.id),
  ...(workflow?.lastReopened?{lastReopened:workflow.lastReopened}:{}),
  ...(unresolved?{blockedTool:unresolved.toolName}:{})};
}
