// Skapar källbilder för appikon och startbild i assets/ (kräver `sharp`, följer med @capacitor/assets).
// Kör sedan:  npx capacitor-assets generate   (görs av `npm run icons`)
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
mkdirSync(out, {recursive: true});

const GREEN = '#0f5c4d', CREAM = '#fffdf8', AMBER = '#f2a516';

// Bok med stjärna, ritad i 64x64-rutnät (samma motiv som i appens huvud)
const logo = (extra = '') => `
  <path d="M10 18c8-3 16-3 22 2 6-5 14-5 22-2v28c-8-3-16-3-22 2-6-5-14-5-22-2z" fill="${CREAM}"/>
  <path d="M32 20v28" stroke="${GREEN}" stroke-width="2.5"/>
  <path d="M16 26c4-1 9-1 12 1M16 32c4-1 9-1 12 1M36 27c3-2 8-2 12-1M36 33c3-2 8-2 12-1" stroke="${GREEN}" stroke-width="2" stroke-linecap="round" opacity=".55" fill="none"/>
  <path d="M46 6l2.2 5.3L54 12.5l-4.3 3.7 1.4 5.6L46 18.8l-5.1 3 1.4-5.6L38 12.5l5.8-1.2z" fill="${AMBER}"/>${extra}`;

// Placerar logon (64x64) centrerad på en duk av given storlek med given skala
const svg = (size, scale, bg) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  ${bg ? `<rect width="${size}" height="${size}" fill="${bg}"/>` : ''}
  <g transform="translate(${size/2} ${size/2}) scale(${size * scale / 64}) translate(-32 -32)">${logo()}</g>
</svg>`;

const png = async (name, s) => { await sharp(Buffer.from(s)).png().toFile(join(out, name)); console.log('✓ assets/' + name); };

await png('icon-only.png',       svg(1024, 0.72, GREEN));
await png('icon-foreground.png', svg(1024, 0.56, null));      // adaptiv ikon: logon inom säkra zonen
await png('icon-background.png', `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${GREEN}"/></svg>`);
await png('splash.png',          svg(2732, 0.16, GREEN));
await png('splash-dark.png',     svg(2732, 0.16, GREEN));
