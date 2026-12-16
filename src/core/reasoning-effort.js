export const defaultReasoningEffort='default';
const levels=['low','medium','high','xhigh'];

export function supportedReasoningEfforts(values){
  return Array.isArray(values)?levels.filter(level=>values.includes(level)):[];
}

export function validateReasoningEffort(value=defaultReasoningEffort,{think,supported}={}){
  if(value===defaultReasoningEffort)return value;
  const reject=message=>{throw Object.assign(new Error(message),{status:400});};
  if(!levels.includes(value))reject('ระดับ Reasoning ไม่ถูกต้อง');
  if(think===false)reject('เลือกระดับ Reasoning ได้เมื่อเปิด Think หรือใช้ Auto');
  if(supported!==undefined&&!supported.includes(value))
    reject('โมเดลนี้ไม่รองรับระดับ Reasoning ที่เลือก กรุณาเลือกจากรายการหรือใช้ค่าเริ่มต้นของผู้ให้บริการ');
  return value;
}
