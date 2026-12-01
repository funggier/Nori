import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const bundles=[
  ['Local Computer (copied LConnect)','Plugins/LocalComputer/vendor'],
  ['Creative Apps (copied VGate)','Plugins/CreativeApps/vendor'],
  ['Web Access (Nori dependencies)','Plugins/WebAccess/vendor']
];
const rows=[];
for(const [label,relative] of bundles){
  const directory=path.join(root,relative);
  const lockFile=path.join(directory,'package-lock.json');
  if(!fs.existsSync(lockFile))throw new Error('Missing dependency lockfile: '+relative);
  const lock=JSON.parse(fs.readFileSync(lockFile,'utf8'));
  for(const [key,record] of Object.entries(lock.packages||{})){
    if(!key.startsWith('node_modules/')&&!key.includes('/node_modules/'))continue;
    const relativeParts=key.split('/').filter(Boolean);
    const folder=path.join(directory,...relativeParts);
    const manifestPath=path.join(folder,'package.json');
    if(!fs.existsSync(manifestPath))continue; // Optional/platform-specific package not bundled.
    const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
    const licensed=manifest.license??record.license;
    const license=typeof licensed==='string'?licensed:
      licensed&&typeof licensed==='object'?licensed.type||'Undeclared':'Undeclared';
    rows.push({
      bundle:label,name:String(manifest.name||key),version:String(manifest.version||record.version||'?'),
      license,folder:path.relative(root,folder).replaceAll('\\','/'),
      licenseFile:fs.readdirSync(folder).some(f=>/^licen[sc]e(\.|$)|^copying(\.|$)|^unlicense(\.|$)/i.test(f))
    });
  }
}
rows.sort((a,b)=>a.bundle.localeCompare(b.bundle)||a.name.localeCompare(b.name)||a.version.localeCompare(b.version));
const key=x=>x.replaceAll('|','\\|').replaceAll('\n',' ');
const lines=[
'# Bundled npm Dependency License Inventory',
'',
'Generated from **installed, packaged production dependencies** and their original package-lock files. The authoritative license is each package’s own license file and/or package metadata; this inventory does not replace the original licenses.',
'',
'Generate again after updating dependencies: `node scripts/generate-dependency-licenses.mjs`. Packages absent from the local installation (e.g., platform-optional packages) are not included.',
'',
'| Bundled Plugin | npm Package | Version | Declared License | License File Present |',
'| --- | --- | --- | --- | --- |',
...rows.map(x=>`| ${key(x.bundle)} | ${key(x.name)} | ${key(x.version)} | ${key(x.license)} | ${x.licenseFile?'Yes':'See package metadata'} |`),
'',
'Note: All modules are bundled inside their corresponding Plugin’s `vendor/node_modules/` tree, including original license files when present. Their licenses remain those of their authors regardless of the Apache-2.0 license on Nori’s original Core.',
'',
'Node.js runtime itself is separately documented in `THIRD_PARTY_LICENSES.md` and `third_party/nodejs/LICENSE`.',
''
];
const output=path.join(root,'docs','DEPENDENCY_LICENSES.md');
fs.writeFileSync(output,lines.join('\n'),'utf8');
const missing=rows.filter(x=>x.license==='Undeclared');
console.log(JSON.stringify({generated:output,packages:rows.length,
  licenseCounts:Object.fromEntries([...new Set(rows.map(x=>x.license))].map(x=>[x,rows.filter(r=>r.license===x).length])),
  missing:missing.map(x=>x.bundle+':'+x.name),withoutLicenseFile:rows.filter(x=>!x.licenseFile).length}));
if(missing.length)process.exitCode=2;
