// Kopierar OCR-motorn (Tesseract.js) och svenskt språkpaket till public/ocr så att
// textavläsningen fungerar helt utan internet inne i appen.
import { cpSync, mkdirSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'public', 'ocr');

const need = [
  join(nm, 'tesseract.js', 'dist', 'worker.min.js'),
  join(nm, 'tesseract.js-core'),
  join(nm, '@tesseract.js-data', 'swe', '4.0.0_best_int', 'swe.traineddata.gz')
];
for (const p of need){
  if (!existsSync(p)){ console.error('Saknas: ' + p + '\nKör "npm install" först.'); process.exit(1); }
}

rmSync(out, {recursive: true, force: true});
mkdirSync(join(out, 'core'), {recursive: true});
mkdirSync(join(out, 'lang'), {recursive: true});

cpSync(need[0], join(out, 'worker.min.js'));
// Endast LSTM-varianterna används (oem = 1). Tesseract.js väljer själv rätt variant för enheten.
for (const f of readdirSync(need[1])){
  if (/^tesseract-core.*-lstm\.wasm\.js$/.test(f) || /^tesseract-core-lstm\.wasm\.js$/.test(f)){
    cpSync(join(need[1], f), join(out, 'core', f));
  }
}
cpSync(need[2], join(out, 'lang', 'swe.traineddata.gz'));
console.log('OCR-filer kopierade till public/ocr');
