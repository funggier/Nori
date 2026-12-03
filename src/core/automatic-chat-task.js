import {isReadOnlyAction} from './durable-tasks.js';

const exactContinuation=/^(?:(?:โอเค(?:ครับ|ค่ะ)?|ok(?:ay)?)[, ]+)?(?:ทำต่อ(?:เลย|ได้เลย|จากที่ค้าง(?:อยู่|ไว้)?)?(?:ครับ|ค่ะ|นะครับ)?|ต่อเลย(?:ครับ|ค่ะ|นะครับ)?|ดำเนินงานต่อ(?:ได้เลย|เลย)?(?:ครับ|ค่ะ|นะครับ)?|(?:please )?(?:continue|resume)(?: (?:this|the|that) (?:work|task)| working)?(?: please)?)$/iu;
const maybeSecret=/(?:https?:\/\/[^/\s]+@|\b(?:sk-[\w-]{12,}|gh[oprsu]_[a-z0-9]{12,}|AKIA[A-Z0-9]{16}|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b|\b(?:password|secret|credential|bearer|api[_ -]?key|token)\b|\b\d[\d -]{10,24}\d\b|รหัสผ่าน|โทเคน)/iu;
const effectPlugins=new Set(['LocalComputer','CreativeApps','WebAccess']);

export function automaticTaskGoal(content){
 const first=String(content).trim().split(/\r?\n/,1)[0];
 return !first||maybeSecret.test(first)?'Work requested in Chat':first.slice(0,240).trim();
}
export function tracksWorkEffect({pluginId,risk}){
 return effectPlugins.has(pluginId)&&!isReadOnlyAction(risk);
}
export function taskForChat(session,taskId,content,getTask,findWorkspaceTask){
 if(taskId!==undefined&&taskId!==null&&taskId!=='')return String(taskId);
 if(session.handoff?.taskId&&session.handoff.provenance?.automaticTask!==true)return session.handoff.taskId;
 const previous=session.automaticTaskId||session.handoff?.taskId;
 const request=content.trim().replace(/[.!?。！？]+$/u,'').replace(/\s+/gu,' ');
 if(!exactContinuation.test(request))return null;
 const task=previous?getTask(previous):findWorkspaceTask();
 if(!task)return null;
 return ['planned','paused','needs_review'].includes(task.status)?task.id:null;
}
