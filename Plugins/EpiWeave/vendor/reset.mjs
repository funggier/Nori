import { createInterface } from 'node:readline/promises';
import { stdin, stdout, stderr } from 'node:process';
import { KnowledgeStore } from './store.mjs';

const argv=process.argv.slice(2);
const yes=argv.includes('--yes'),statsOnly=argv.includes('--stats');
if(argv.some(x=>!['--yes','--stats'].includes(x)) || (yes&&statsOnly)){
  stderr.write('Usage: node src/reset.mjs [--stats | --yes]\n');
  process.exitCode=2;
}else{
  let store;
  try{
    store=new KnowledgeStore();
    const before=store.stats();
    stdout.write('EpiWeave Global Knowledge Store\n');
    stdout.write('Database: '+before.database+'\n');
    stdout.write('Entities: '+before.counts.entities+', Claims: '+before.counts.claims+', Evidence: '+before.counts.evidence+', Events: '+before.counts.events+'\n');
    if(statsOnly) stdout.write('Mode: read-only inspection. No changes.\n');
    else{
      let approved=yes;
      if(!yes){
        stdout.write('WARNING: permanently removes ALL EpiWeave knowledge for ALL SessionGroups.\n');
        stdout.write('Nori Sessions, Groups, Config, Credentials and OngoingUnderstanding are NOT modified.\n');
        const rl=createInterface({input:stdin,output:stdout});
        try{
          const answer=await rl.question('Confirm global knowledge RESET? Type Y or y: ');
          approved=answer==='Y'||answer==='y';
        }finally{rl.close();}
      }
      if(!approved) stdout.write('Cancelled. Knowledge unchanged.\n');
      else{
        const result=store.reset(),after=store.stats();
        stdout.write('RESET SUCCESS. '+JSON.stringify({removed:result.removed,remaining:after.counts,generation:after.generation,at:result.at})+'\n');
        stdout.write('Database stays accessible to running EpiWeave processes; no restart required.\n');
      }
    }
  }catch(error){
    stderr.write('RESET FAILED: '+String(error?.message||error)+'\n');
    process.exitCode=1;
  }finally{store?.close();}
}
