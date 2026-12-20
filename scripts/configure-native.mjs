// Lägger in behörigheter (mikrofon, kamera, taligenkänning, bilder) i de genererade
// plattformsprojekten. Säkert att köra flera gånger (idempotent).
//   node scripts/configure-native.mjs            -> alla plattformar som finns
//   node scripts/configure-native.mjs android
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv[2];

/* ---------------- Android ---------------- */
function configureAndroid(){
  const file = join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!existsSync(file)){ console.log('· android: inget projekt – hoppar över'); return; }
  let xml = readFileSync(file, 'utf8');
  const nl = xml.includes('\r\n') ? '\r\n' : '\n';
  const add = [];
  const perm = n => `<uses-permission android:name="android.permission.${n}" />`;
  const feat = (n) => `<uses-feature android:name="android.hardware.${n}" android:required="false" />`;

  // CAMERA måste vara deklarerad – då ber kamerapluginet om tillåtelse med Androids vanliga dialog.
  if (!xml.includes('android.permission.RECORD_AUDIO')) add.push(perm('RECORD_AUDIO'));
  if (!xml.includes('android.permission.CAMERA')) add.push(perm('CAMERA'));
  if (!xml.includes('android.hardware.camera')) add.push(feat('camera'));
  if (!xml.includes('android.hardware.microphone')) add.push(feat('microphone'));

  if (add.length){
    const block = add.map(l => '    ' + l).join(nl) + nl;
    if (xml.includes('<uses-permission android:name="android.permission.INTERNET" />')){
      xml = xml.replace('<uses-permission android:name="android.permission.INTERNET" />',
        '<uses-permission android:name="android.permission.INTERNET" />' + nl + block.trimEnd());
    } else {
      xml = xml.replace('</manifest>', block + '</manifest>');
    }
    writeFileSync(file, xml);
    console.log('✓ android: la till ' + add.length + ' rader i AndroidManifest.xml');
  } else console.log('✓ android: manifestet var redan konfigurerat');
}

/* ---------------- iOS ---------------- */
const IOS_KEYS = {
  NSMicrophoneUsageDescription: 'Läxläraren lyssnar på när barnet läser högt, så att appen kan följa med i texten och hjälpa till när barnet fastnar.',
  NSSpeechRecognitionUsageDescription: 'Läxläraren använder taligenkänning för att förstå vilka ord barnet läser och för att bedöma läsningen.',
  NSCameraUsageDescription: 'Läxläraren använder kameran för att fotografera sidor i läseboken så att texten kan läsas av.',
  NSPhotoLibraryUsageDescription: 'Läxläraren behöver åtkomst till dina bilder för att kunna läsa av text från sidor du valt.',
  NSPhotoLibraryAddUsageDescription: 'Läxläraren kan spara foton du tar av läsesidor i ditt bildbibliotek.'
};
function configureIos(){
  const file = join(root, 'ios', 'App', 'App', 'Info.plist');
  if (!existsSync(file)){ console.log('· ios: inget projekt – hoppar över'); return; }
  let xml = readFileSync(file, 'utf8');
  const nl = xml.includes('\r\n') ? '\r\n' : '\n';
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = [];
  for (const [k, v] of Object.entries(IOS_KEYS)){
    if (!xml.includes(`<key>${k}</key>`)) lines.push(`\t<key>${k}</key>${nl}\t<string>${esc(v)}</string>`);
  }
  if (lines.length){
    const i = xml.lastIndexOf('</dict>');
    xml = xml.slice(0, i) + lines.join(nl) + nl + xml.slice(i);
    writeFileSync(file, xml);
    console.log('✓ ios: la till ' + lines.length + ' användningstexter i Info.plist');
  } else console.log('✓ ios: Info.plist var redan konfigurerad');
}

if (!only || only === 'android') configureAndroid();
if (!only || only === 'ios') configureIos();
