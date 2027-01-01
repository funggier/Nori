import {verifyLocalPythonRuntimeSource} from '../localpython.js';
if(process.argv.length!==3)throw Error('Expected portable LocalPython runtime source directory');
console.log(JSON.stringify(await verifyLocalPythonRuntimeSource(process.argv[2])));