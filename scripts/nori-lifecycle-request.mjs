import fs from 'node:fs';
import {requestNoriJson} from '../src/core/lan-https.js';
try {
 const request=JSON.parse(fs.readFileSync(0,'utf8'));
 console.log(JSON.stringify(await requestNoriJson(request)).replace(/[^\x00-\x7f]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')));
}catch(error) {
 console.error(error.message);
 process.exitCode=1;
}
