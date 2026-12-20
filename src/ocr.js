/* =========================================================
   Textavläsning (OCR) av bilder – körs helt på enheten.
   Tesseract-filerna (motor + svenskt språkpaket) paketeras i appen
   (se scripts/copy-ocr-assets.mjs) så det fungerar utan internet.
   Om de lokala filerna saknas försöker vi med nätet som reserv.
   ========================================================= */

async function toCanvas(file){
  let src;
  try{ src = await createImageBitmap(file, {imageOrientation:'from-image'}); }
  catch(e){
    src = await new Promise((res, rej) => {
      const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file);
    });
  }
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  const sc = Math.min(1, 2400 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * sc); c.height = Math.round(h * sc);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function cleanOcr(t){
  return t.replace(/\r/g, '')
    .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\u0000')
    .replace(/\n/g, ' ')
    .replace(/\u0000/g, '\n\n')
    .replace(/ ?\n ?/g, '\n')
    .trim();
}

const abs = p => new URL(p, document.baseURI).href;

async function makeWorker(logger){
  const { createWorker } = await import('tesseract.js');
  try{
    return await createWorker('swe', 1, {
      workerPath: abs('ocr/worker.min.js'),
      corePath: abs('ocr/core'),
      langPath: abs('ocr/lang'),
      gzip: true,
      workerBlobURL: false,
      logger,
      errorHandler: e => console.warn('OCR-worker', e)
    });
  }catch(e){
    console.warn('Lokal OCR kunde inte startas, försöker via nätet', e);
    return await createWorker('swe', 1, {logger});
  }
}

/* files: File[]. onProgress(fraction, message). onEach(index, text) efter varje bild. */
export async function ocrFiles(files, {onProgress, onEach} = {}){
  let cur = 0;
  const total = files.length;
  const logger = m => {
    if (!onProgress) return;
    if (m.status === 'recognizing text') onProgress(((cur - 1) + m.progress) / total, 'Läser bild ' + cur + ' av ' + total + '… ' + Math.round(m.progress * 100) + ' %');
    else if (cur === 0 && m.progress !== undefined) onProgress(null, 'Förbereder textläsaren… ' + Math.round(m.progress * 100) + ' %');
  };
  onProgress && onProgress(0, 'Förbereder textläsaren…');
  const worker = await makeWorker(logger);
  const texts = [];
  try{
    for (let i = 0; i < files.length; i++){
      cur = i + 1;
      onProgress && onProgress(i / total, 'Läser bild ' + cur + ' av ' + total + '…');
      const canvas = await toCanvas(files[i]);
      const res = await worker.recognize(canvas);
      const txt = cleanOcr(res.data.text || '');
      texts.push(txt);
      onEach && onEach(i, txt);
    }
  }finally{
    try{ await worker.terminate(); }catch(e){}
  }
  return texts;
}
