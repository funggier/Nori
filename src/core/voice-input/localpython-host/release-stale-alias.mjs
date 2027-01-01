import {releaseStaleLocalPythonAlias} from '../localpython.js';
if(process.argv.length!==3)throw Error('Expected Nori Data directory');
const released=releaseStaleLocalPythonAlias({dataDir:process.argv[2]});
console.log(released?'NORI_LOCALPYTHON_ALIAS_RELEASED':'NORI_LOCALPYTHON_ALIAS_NOT_PRESENT');