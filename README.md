# Magnolia Downloader

Download video / MP3 / foto dari Instagram, YouTube, TikTok, X, Pinterest (dan situs lain yang didukung yt-dlp). Tanpa Claude.

- **Utama (NAS, 24 jam):** http://192.168.1.12:4322 — container `magnolia-downloader`
- **Cadangan (PC):** shortcut "Magnolia Downloader" -> `buka.vbs` (kalau NAS mati, nyalain `node server.js` di PC, port 4322)
- **Hasil:** `download/<Platform>/` — video/MP3 + thumbnail `.jpg` nama sama
- **Login (cookies):** taruh file cookies (format Netscape, ekspor pakai ekstensi *Get cookies.txt LOCALLY*) di `cookies/`:
  `instagram.txt`, `x.txt`, dst. Nama file harus mengandung nama situsnya. `cookies.txt` = dipakai buat semua.
  X **wajib** login. IG kadang.

## Pasang di NAS (sekali aja)
1. Copy isi `docker/` ke `\Magnolianas\docker\magnolia-downloader\`
2. DSM > Container Manager > Project > Create
   - Nama: `magnolia-downloader`, Path: `docker/magnolia-downloader`, Source: pakai compose.yaml yang ada > Build/Start
3. Buka http://192.168.1.12:4322

Kode di folder ini langsung dipakai container (di-mount ke /app). Habis ubah kode: restart container.
yt-dlp + gallery-dl di-update otomatis tiap container nyala.

## Jalanin di PC sendiri (buat tim)
Butuh: [Node.js](https://nodejs.org) 20+, Python 3, ffmpeg.
```
git clone https://github.com/magnoliateam/magnolbest.git
cd magnolbest
pip install -U "yt-dlp[default]" gallery-dl
node server.js
```
Buka http://localhost:4322 — hasil masuk `download/`. Di Windows: `winget install Gyan.FFmpeg` buat ffmpeg.
Kalau Python dipanggil `python` (bukan `py`/`python3`), jalankan dengan env `PY=python`.
