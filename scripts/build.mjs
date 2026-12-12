import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
await mkdir(path.join(root,'extension','vendor'),{recursive:true});
for(const file of ['background.js','quick-download.js','core.js','extract.js','load.js','media.js','backup.js','delivery.js','email-ui.js','capture.js','db.js','pdf.js','popup.js','app.js'])await cp(path.join(root,'src',file),path.join(root,'extension',file));
for(const [source,target] of [['@mozilla/readability/Readability.js','Readability.js'],['dompurify/dist/purify.min.js','purify.min.js'],['jszip/dist/jszip.min.js','jszip.min.js'],['pdfjs-dist/build/pdf.min.mjs','pdf.min.mjs'],['pdfjs-dist/build/pdf.worker.min.mjs','pdf.worker.min.mjs']])await cp(path.join(root,'node_modules',source),path.join(root,'extension','vendor',target));
// OCR for scanned PDFs: engine, worker, WebAssembly core and English model all ship inside the extension (nothing is downloaded).
for(const [source,target] of [['tesseract.js/dist/tesseract.min.js','tesseract.min.js'],['tesseract.js/dist/worker.min.js','tesseract-worker.min.js'],['tesseract.js-core/tesseract-core-simd-lstm.wasm.js','tesseract-core/tesseract-core-simd-lstm.wasm.js'],['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz','ocr-lang/eng.traineddata.gz']]){
  await mkdir(path.dirname(path.join(root,'extension','vendor',target)),{recursive:true});
  await cp(path.join(root,'node_modules',source),path.join(root,'extension','vendor',target));
}
await cp(path.join(root,'node_modules/tesseract.js/LICENSE.md'),path.join(root,'extension/vendor/tesseract.js-LICENSE.txt'));
await cp(path.join(root,'node_modules/tesseract.js-core/LICENSE'),path.join(root,'extension/vendor/tesseract.js-core-LICENSE.txt'));
await writeFile(path.join(root,'extension/vendor/ocr-lang/NOTICE.txt'),'eng.traineddata.gz: English model from @tesseract.js-data/eng 1.0.0 (Tesseract tessdata_best, integer-quantised, 4.0.0), Apache License 2.0.\n');
for(const [pkg,file] of [['@mozilla/readability','LICENSE.md'],['dompurify','LICENSE'],['jszip','LICENSE.markdown'],['pdfjs-dist','LICENSE']]){
  await cp(path.join(root,'node_modules',pkg,file),path.join(root,'extension','vendor',`${pkg.replaceAll('/','-')}-LICENSE.txt`));
}
try{await cp(path.join(root,'node_modules/@mozilla/readability/NOTICE'),path.join(root,'extension/vendor/readability-NOTICE.txt'));}catch(e){if(e.code!=='ENOENT')throw e;}
const firefox=path.join(root,'firefox-extension');await cp(path.join(root,'extension'),firefox,{recursive:true});
const manifest=JSON.parse(await readFile(path.join(firefox,'manifest.json'),'utf8'));
if(manifest.background?.service_worker){manifest.background={scripts:[manifest.background.service_worker]};}
manifest.browser_specific_settings={gecko:{id:'pageleaf-local@example.invalid',strict_min_version:'128.0'}};
await writeFile(path.join(firefox,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Built extension/ for Chromium and firefox-extension/ for Firefox.');
