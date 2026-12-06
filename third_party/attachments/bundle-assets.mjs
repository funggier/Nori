import {cp,mkdir,readdir,rm} from 'node:fs/promises';
import path from 'node:path';
import {build} from 'esbuild';

const root=process.cwd();
const pkg=name=>path.join(root,'node_modules',name);
const web=path.join(root,'web');
const monaco=path.join(web,'monaco');
const pdf=path.join(web,'pdfjs');
const notices=path.join(root,'licenses');

await Promise.all([monaco,path.join(pdf,'build'),notices].map(dir=>mkdir(dir,{recursive:true})));
const monacoRoot=pkg('monaco-editor'), monacoVs=path.join(monacoRoot,'esm','vs');
const diff=path.join(pkg('@vscode/diff'),'dist');
await build({
  absWorkingDir:root,
  entryPoints:{
    editor:'./monaco-entry.mjs',
    'editor.worker':path.join(monacoVs,'editor','editor.worker.js'),
    'json.worker':path.join(monacoVs,'language','json','json.worker.js'),
    'css.worker':path.join(monacoVs,'language','css','css.worker.js'),
    'html.worker':path.join(monacoVs,'language','html','html.worker.js'),
    'ts.worker':path.join(monacoVs,'language','typescript','ts.worker.js'),
    worker:path.join(diff,'worker.js'),
  },
  outdir:monaco,bundle:true,splitting:true,minify:true,format:'esm',platform:'browser',target:'es2022',
  entryNames:'[name]',chunkNames:'[name]-[hash]',assetNames:'assets/[name]-[hash]',
  loader:{'.ttf':'file','.woff':'file','.woff2':'file','.wasm':'file','.svg':'file'},
  legalComments:'linked',
});
for(const name of (await readdir(diff)).filter(name=>name.endsWith('.wasm')))
  await cp(path.join(diff,name),path.join(monaco,name));

const pdfRoot=pkg('pdfjs-dist');
for(const name of ['cmaps','iccs','standard_fonts','wasm'])
  await cp(path.join(pdfRoot,name),path.join(pdf,name),{recursive:true});
for(const name of ['pdf','pdf.worker','pdf.sandbox','pdf.renderer'])
  await cp(path.join(pdfRoot,'build',name+'.min.mjs'),path.join(pdf,'build',name+'.mjs'));

// Preserve the text of licenses for bundled Monaco and its browser dependencies.
for(const name of ['monaco-editor','dompurify','marked','@vscode/diff']){
  const dir=pkg(name);
  for(const file of await readdir(dir))
    if(/^(license|thirdpartynotices)/i.test(file))
      await cp(path.join(dir,file),path.join(notices,name.replace('/','-')+'-'+file));
}
// The server uses only PDF.js legacy code and the asset folders above.
for(const dir of ['build','legacy/build']){
  for(const file of await readdir(path.join(pdfRoot,dir)))
    if(file.endsWith('.map')||file.endsWith('.min.mjs'))
      await rm(path.join(pdfRoot,dir,file));
}
