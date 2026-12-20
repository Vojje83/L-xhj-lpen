# Läxläraren – app för Android och iPhone/iPad

Samma funktioner som webbsidan, men som riktig app (Capacitor). Appen ber om mikrofon, taligenkänning
och kamera med telefonens vanliga behörighetsdialoger – första gången funktionen behövs.

## Innehåll

| Sökväg | Vad |
|---|---|
| `src/logic.js` | Ren logik: åldersprofiler, ordmatchning, stavelser, bedömning (enhetstestad) |
| `src/platform.js` | Mikrofon, taligenkänning, uppläsning, kamera/galleri, skärm-på. Native plugin i appen, webb-API i webbläsare |
| `src/ocr.js` | Textavläsning av bilder (Tesseract, svenska) – paketerad i appen, fungerar utan internet |
| `src/app.js`, `src/styles.css`, `index.html` | Gränssnittet |
| `android/`, `ios/` | Färdiga Capacitor-projekt med behörigheter inlagda |
| `android/app/src/main/java/se/laxlararen/app/LongSpeechPlugin.java` | Egen Android-plugin för taligenkänning (längre tystnadstid, tyst omstart) |
| `.github/workflows/ci.yml` | GitHub Actions: tester, webbygge och Android-APK (och manuell iOS-kompilering) |
| `scripts/configure-native.mjs` | Lägger in behörigheter i `AndroidManifest.xml` och `Info.plist` |
| `assets/` + `scripts/make-icons.mjs` | Källor till appikon och startbild |
| `tests/` | Enhetstester (`npm test`) |

## Förutsättningar

- **Node.js 24 eller nyare (krävs av Capacitor CLI 9)**
- **Android:** Android Studio (senaste). Det följer med JDK 21 som bygget kräver.
- **iPhone/iPad:** en **Mac** med Xcode (senaste). iOS-appar kan inte byggas på Windows.
  Utan Mac kan ni använda en molnbyggtjänst (t.ex. Codemagic eller Ionic Appflow) – projektet i `ios/` är redo för det.

## Kom igång

```powershell
npm install
npm test          # 14 enhetstester för logiken
npm run dev       # provkör i webbläsaren på http://localhost:5173
```

## Android

```powershell
npm run android   # bygger webbdelen, synkar och öppnar Android Studio
```

1. Koppla in telefonen (slå på *Utvecklaralternativ → USB-felsökning*) eller starta en emulator.
2. Tryck på ▶ **Run** i Android Studio. Appen installeras och startar.
3. **Egen APK att dela:** *Build → Build Bundle(s) / APK(s) → Build APK(s)*.
4. **Google Play:** *Build → Generate Signed Bundle / APK → Android App Bundle (.aab)* och ladda upp i Play Console.

## iPhone / iPad (på Mac)

```bash
npm install
npm run ios       # bygger webbdelen, synkar och öppnar Xcode
```

1. I Xcode: välj målet **App → Signing & Capabilities** och välj ert **Team** (ett gratis Apple-ID räcker för egen telefon).
2. Välj telefonen längst upp och tryck ▶. (Första gången: *Inställningar → Allmänt → VPN och enhetshantering → Lita på*.)
3. **App Store/TestFlight:** *Product → Archive* och sedan *Distribute App* (kräver Apple Developer Program).

## Behörigheter – så fungerar det

Frågorna visas i sammanhanget, som i andra appar:

| När | Android | iPhone/iPad |
|---|---|---|
| Du trycker **Starta läsning** eller **Testa mikrofon** | Mikrofon (`RECORD_AUDIO`) | Mikrofon **och** Taligenkänning |
| Du trycker **Ta foto** | Kamera (`CAMERA`) | Kamera |
| Du trycker **Välj bilder** | Systemets bildväljare (kräver ingen behörighet) | Bilder (urval) |
| Uppläsning i högtalaren | Ingen behörighet behövs | Ingen behörighet behövs |

- Nekar användaren visar appen en tydlig ruta med var man slår på det igen (Inställningar → Appar/Läxläraren).
- Texterna som iOS visar i dialogerna ligger i `scripts/configure-native.mjs` (på svenska). Ändra där och kör `npm run sync`.
- `npm run sync` lägger alltid tillbaka behörigheterna om du skapar om plattformsmapparna.

## Ändra namn, ID och ikon

- **Appnamn / paket-ID:** `capacitor.config.json` (`appName`, `appId`, standard `se.laxlararen.app`).
  Välj ert slutliga `appId` **innan** ni publicerar och skapa om plattformarna: ta bort `android/` och `ios/` och kör `npm run setup:android` / `npm run setup:ios`.
- **Ikon/startbild:** ändra `scripts/make-icons.mjs` (eller lägg egna PNG i `assets/`) och kör `npm run icons`.

## Bra att veta (begränsningar)

- **Taligenkänning kräver internet** på de flesta enheter. Android använder Googles röstigenkänning (appen *Google* måste finnas),
  iPhone använder Apples. Ljudet kan skickas till Google/Apple.
- **Android – igenkänningen:** appen använder en egen liten plugin (`LongSpeechPlugin.java`) som ber Googles
  igenkännare vänta **6 sekunder** på tystnad, startar om sessionen direkt när den ändå slutar och **tystar start-pipet**
  vid omstart (ljudströmmarna tystas i max 0,7 s). Googles igenkännare får ignorera tystnadsönskemålet, och många
  telefoner avslutar fortfarande efter några sekunders paus – då startar appen om, och ord som sägs precis under omstarten
  (någon tiondels sekund) kan missas. Helt kontinuerlig igenkänning kräver igenkänning på enheten (t.ex. Vosk) – inte inbyggt.
  Saknas pluginen faller appen tillbaka på `@capacitor-community/speech-recognition`.
- **Svensk röst:** rösten installeras **på telefonen** (systemets talsyntes), inte i appen. Saknas den varnar appen.
  På Android finns en knapp som öppnar installationen (*Installera svensk röst*); annars: sök *Text till tal* i inställningarna →
  motor *Speech Services by Google* → kugghjulet → *Installera röstdata* → Svenska. iPhone: *Hjälpmedel → Talat innehåll → Röster → Svenska*.
  Menynamn varierar mellan telefonmärken.
- **Emulator/simulator** har ofta ingen fungerande taligenkänning – prova på en riktig telefon.
- **OCR** körs på telefonen och är långsammare där än på dator (räkna med några sekunder per sida). Skarpa, raka foton i bra ljus ger bäst resultat.
- Bedömningen är ett stöd baserat på taligenkänning – inte en ersättning för lärarens bedömning.

## Vad som är provat

- Enhetstester av logiken, produktionsbygge, `cap sync` för båda plattformarna, XML-validering av manifest och Info.plist.
- Hela appen i webbläsare med simulerat tal; OCR med de paketerade filerna (utan internet) på en svensk testtext.
- **Inte provat:** att Java-koden i `LongSpeechPlugin.java` kompilerar (ingen JDK här – GitHub Actions-jobbet *android* kompilerar den första gången) och hur den beter sig på riktiga telefoner.
- **Inte provat:** körning på riktig Android- eller iOS-enhet (ingen Android SDK/JDK eller Mac fanns tillgänglig vid bygget) –
  alltså inte de inbyggda behörighetsdialogerna, mikrofon/taligenkänning, uppläsning eller kamera i själva appen.

## GitHub

Projektet är förberett för ett eget repository. Det som **inte** checkas in (se `.gitignore`): `node_modules/`, `dist/`,
`public/ocr/` (kopieras från `node_modules` vid bygge), nycklar/keystores och `.env`.
`android/` och `ios/` **ska** checkas in – där ligger behörigheterna och den egna pluginen.

```powershell
git add -A
git commit -m "Första version av Läxläraren"
git branch -M main
git remote add origin https://github.com/<ditt-konto>/<repo-namn>.git
git push -u origin main
```

Efter första pushen kör **GitHub Actions** (`.github/workflows/ci.yml`) automatiskt:

1. `test` – enhetstester och webbygge.
2. `android` – bygger en **debug-APK** (hämtas under *Actions → körningen → Artifacts → laxlararen-debug-apk*) och kompilerar därmed även Java-pluginen.
3. `ios` – körs bara manuellt (*Actions → CI → Run workflow*): osignerad kompilering på macOS. En installerbar iPhone-app kräver Apple Developer-konto och signering.

**Signerad release (Google Play):** skapa en keystore lokalt, lägg den aldrig i repot. Lägg i stället nyckeln som *GitHub Secrets* om ni vill bygga signerat i Actions.

> Licens: ingen licensfil medföljer. Lägg till en (`LICENSE`) enligt vad ni vill tillåta innan repot görs publikt.
