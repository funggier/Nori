const boundedText=(value,max=240)=>typeof value==='string'?value.trim().slice(0,max):'';
const validProvider=value=>['ollama','openrouter','opencode','chatgpt','llamacpp'].includes(value)?value:undefined;

// Persist only meaningful, user-visible status milestones. Streaming tokens and
// high-frequency projections remain live; their authoritative records are
// stored by the message, Task, Context or Understanding owners.
export function sessionDisplayEvent(event,data={}) {
  let summary='';
  switch(event){
    case 'agent_step': {
      const step=boundedText(data.step,100).replaceAll('_',' ');
      summary=[step,boundedText(data.pluginId,80),boundedText(data.toolName,100),boundedText(data.query,180),
        Number.isSafeInteger(data.count)?'count '+data.count:''].filter(Boolean).join(' · ');
      break;
    }
    case 'provider_retry':
      summary=[boundedText(data.provider,40),boundedText(data.reason,120)].filter(Boolean).join(' · ');
      break;
    case 'workflow_planned':
      summary=Number.isSafeInteger(data.stageCount)?'Planned '+data.stageCount+' stages':'Workflow planned';
      break;
    case 'workflow_checkpoint': {
      const stage=Number.isSafeInteger(data.stage)?'Stage '+data.stage:boundedText(data.stage,100);
      summary=[stage,Number.isSafeInteger(data.stageCount)?'of '+data.stageCount:''].filter(Boolean).join(' ');
      break;
    }
    case 'checking_evidence':
      summary=boundedText(data.taskId,100)||'Checking previous action evidence';
      break;
    case 'task_evidence_confirmed':
      summary=boundedText(data.taskId,100)||'Previous action evidence confirmed';
      break;
    case 'context_pressure':
      summary=boundedText(data.message,1000)||'Context pressure detected';
      break;
    case 'suspension_state':
      summary=boundedText(data.state,100)||'Execution state changed';
      break;
    case 'suspension_checkpoint':
      summary=(data.persisted===true?'Execution checkpoint saved':'Execution checkpoint not confirmed')+
        (boundedText(data.phase,80)?' · '+boundedText(data.phase,80):'');
      break;
    case 'work_checkpoint_error':
      summary=boundedText(data.message,1000)||'Could not persist execution checkpoint';
      break;
    default:return null;
  }
  return {event,summary,...(validProvider(data.provider)?{provider:data.provider}:{})};
}
