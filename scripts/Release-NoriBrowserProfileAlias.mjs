import {releaseStaleProfileAlias} from '../Plugins/WebAccess/vendor/browser-profile-alias.mjs';
if(process.argv.length!==3)throw Error('Expected Nori Data directory');
const released=releaseStaleProfileAlias({dataDir:process.argv[2]});
console.log(released?'NORI_BROWSER_ALIAS_RELEASED':'NORI_BROWSER_ALIAS_NOT_PRESENT');
