<p align="center"><img src="src/renderer/assets/logo-512.png" width="160" alt="SlaxxCUT"></p>

<h1 align="center">SlaxxCUT</h1>
<p align="center"><b>Modernes Videoschnittprogramm · Modern video editor</b><br>macOS (Apple Silicon) · Windows · Linux (AppImage)<br><i>Done by IT-DUMMKOPFEN</i></p>

---

## 🇩🇪 Deutsch

### Download
Die fertigen Programme findest du unter **[Releases](https://github.com/IT-DUMMKOPFEN/SlaxxCUT/releases)**:

| System | Datei |
|---|---|
| macOS (Apple Silicon M1–M4) | `SlaxxCUT-x.y.z-macOS-AppleSilicon.dmg` |
| Windows | `SlaxxCUT-x.y.z-Windows-Setup.exe` (Installer) oder `…-Portable.exe` |
| Linux | `SlaxxCUT-x.y.z-Linux-x86_64.AppImage` |

**macOS:** DMG öffnen, SlaxxCUT in „Programme“ ziehen. Weil die App nicht von Apple notarisiert ist, einmalig im Terminal:
```
xattr -cr /Applications/SlaxxCUT.app
```
**Linux:** `chmod +x SlaxxCUT-*.AppImage` und starten (ggf. wird `libfuse2` benötigt).

### Funktionen
- **Oberfläche:** links Medien / Effekte / Übergänge (Reiter), Mitte Quellvorschau, rechts Schnitt-Vorschau, darunter Werkzeugleiste und Timeline
- **Import** per Knopf oder Drag & Drop: Video (MP4, MOV, MKV, AVI, WebM …), Audio (MP3, WAV, FLAC, AAC, OGG …), Bilder (JPG, PNG, WebP, HEIC …) – nicht direkt abspielbare Formate bekommen automatisch eine Vorschau-Datei (Proxy)
- **Timeline** mit bis zu 10 Spuren (+/−), Magnet/Einrasten (abschaltbar), Zoom per **mittlerer Maustaste + hoch/runter**, Strg/⌘ + Mausrad oder Trackpad-Pinch
- Schneiden, Trimmen (auf Wunsch mit Nachrücken), Klinge, Löschen mit Lückenschluss, Kopieren/Einfügen, Rückgängig/Wiederholen
- **Verknüpfen & Gruppieren:** abgetrennter Ton bleibt mit dem Bild verbunden, eigene Gruppen mit `G`
- **Effekte kopieren** auf beliebig viele Clips · mit `↑`/`↓` von Schnitt zu Schnitt springen
- **Szenen erkennen:** zerteilt ein Video automatisch an jedem harten Schnitt · **Takt erkennen:** Marker auf den Schlägen der Musik
- **Ein-/Ausblenden** direkt am Clip (Anfasser oben links/rechts) für Bild und Ton
- **Effekte (über 40):** Bewegung (Bewegen mit Zoom + Zielen, Zoom, Pan & Scan, Wackeln, Parallax, Takt-Zoom, Drehen, Zeitlupe/-raffer, Rückwärts, Standbild, Verwackeln reduzieren) · Look (S/W, Sepia, Vintage, Film, Color Grading + LUT, Duotone, HDR, Negativ, Farbton, Comic, VHS, Leuchten, Vignette, Schattenkino mit allen Reglern) · Bild (Weichzeichner, Schärfen, Spiegeln, Drehen, Zuschneiden, Verpixeln auch nur eines Bereichs, Greenscreen, Bild-im-Bild)
- **Überlagerungen als Schleife:** Regen, Schnee, Alter Film (Kratzer, Staub, Flackern, Vignette, Tönung), Filmstreifen mit Perforation links/rechts
- **Anonymisieren mit KI:** erkennt deutsche und europäische Nummernschilder sowie Gesichter und verpixelt oder verwischt sie automatisch – läuft komplett lokal (ONNX Runtime, YOLOv9-Schildermodell, YuNet)
- **Keyframes** für Größe, Position, Drehung, Deckkraft und Lautstärke · **Marker** im Zeitlineal
- **Auto-Übergang:** alle Clips zusammenschieben, um 0,5–2 s überlappen lassen und an jedem Schnitt einen Übergang setzen (wählbar oder zufällig)
- **Übergänge (31) mit Richtung:** Ein-/Ausblenden, Blitz, Überblendung, Wischen (8 Richtungen), Hereingleiten, Schieben, Kreis auf/zu, Jalousie, Zoom, Drehen, Whip Pan, Glitch, Pixel, Unschärfe, Raute, Uhr, Tor, Schachbrett, Punkte, Kacheln, Welle, Kamm, Fallen, Herz, Stern, Quadrat, Kreuz, Spirale, Ringe, Zickzack
- **Text-Vorlagen:** Bauchbinde, Info-Leiste, Titel-Box, Ecken-Badge, Laufschrift, Abspann – Hintergrund als Farbe, Verlauf oder eigenes Bild, Ein-/Ausblend-Animationen, eigene Vorlagen speichern
- **Audio-Modus (kleiner Sound-Editor):** große Wellenform mit Bereichsauswahl, Lautstärke-Hüllkurve, Schneiden/Stille/Fades/Normalisieren/Rückwärts, Solo, Pegelanzeige, Mikrofon-Aufnahme · Filter: Roboterstimme, Höher/Tiefer, Brummen entfernen, Rauschen entfernen (Profil oder automatisch), Klicks entfernen, De-Esser, Hoch-/Tief-/Bandpass, 3- und 10-Band-EQ, Kompressor, Limiter, Hall, Echo, Tonhöhe, Mono, Kanäle, Balance, Stille entfernen
- **Export:** Video als MP4 oder MOV (H.264, H.265, AV1 oder ProRes 422) und als GIF, in 4K, 2K, 1080p, 720p, 480p, 360p · 16:9, 21:9 (720p–4K), 4:3 (Ausschnitt wählbar), 9:16, 1:1 · Grafikkarten-Beschleunigung · nur Ton als WAV, MP3, FLAC, OGG, M4A · Einzelbild als PNG · Bereich: alles, Auswahl oder zwischen Markern
- Deutsch & Englisch, Tag- und Nachtmodus in den Logo-Farben, Tooltips nach 1 s, Hilfe (DE/EN), Info-Seite mit allen Lizenzen, automatische Sicherung mit bis zu 20 Ständen pro Projekt, zuletzt geöffnete Projekte

### Selbst bauen
```
npm install
npm start            # starten
npm run dist:mac     # bzw. dist:win / dist:linux
```
Die GitHub-Action `.github/workflows/build.yml` baut bei jedem Tag `v*` alle drei Versionen und legt sie als Release ab.

---

## 🇬🇧 English

### Download
Get the ready-to-run programs from **[Releases](https://github.com/IT-DUMMKOPFEN/SlaxxCUT/releases)** (macOS Apple Silicon DMG, Windows installer/portable EXE, Linux AppImage).

**macOS:** open the DMG and drag SlaxxCUT to “Applications”. The app isn't notarized by Apple, so run once in Terminal: `xattr -cr /Applications/SlaxxCUT.app`
**Linux:** `chmod +x SlaxxCUT-*.AppImage` and start it (some systems need `libfuse2`).

### Features
Three-tab media/effects/transitions panel, source and edit previews, toolbar, timeline with up to 10 tracks, snapping, middle-mouse/pinch zoom, ripple trimming, linked picture and sound, groups, copy effects between clips, scene detection, beat detection, fades on clips, 40+ motion/look/picture effects (incl. AI anonymizing of German/European number plates and faces, move = zoom & aim, shadow play, green screen, pixelate area, reverse, stabilize), keyframes, markers, 31 transitions with selectable direction, one-click auto transitions (overlap 0.5–2 s, chosen or random), looping overlays (rain, snow, old film, film strip), text templates (lower third, info bar, ticker, credits …) with color/gradient/own picture background, an audio mode that works as a small sound editor (waveform selection, volume envelope, robot voice, pitch up/down, hum/noise/click removal, EQ, compressor, reverb, recording …), export to MP4/MOV (H.264, H.265, AV1 or ProRes) and GIF from 360p to 4K in 16:9, 21:9 (720p–4K), 4:3 (with selectable window), 9:16 and 1:1 with hardware acceleration, audio export to WAV/MP3/FLAC/OGG/M4A and PNG stills, German/English UI, day/night mode, backup versions, recent projects, built-in help and license page.

### Build
```
npm install && npm start
```

---

### Lizenz / License
SlaxxCUT is free software under the **GNU GPL v3.0 or later** (see `LICENSE`).
Bundled: FFmpeg via `ffmpeg-static` (GPL), Electron (MIT), fonts Inter, Montserrat, Roboto, Anton, Archivo Black, Bitter, Crimson Text, Comic Relief (SIL OFL 1.1, see `licenses/`).

*Geschrieben von IT-DUMMKOPFEN mit Hilfe einer KI. · Written by IT-DUMMKOPFEN with the help of an AI.*
