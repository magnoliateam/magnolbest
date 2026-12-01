// Magnolia Downloader — download video/audio/foto dari IG, YouTube, TikTok, X, Pinterest (yt-dlp + gallery-dl).
// Utama: container Docker di NAS (jalan 24 jam) -> http://192.168.1.12:4322
// Cadangan di PC: node server.js -> http://localhost:4322
// Hasil: <folder ini>/download/<Platform>/
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const ROOT = __dirname;                                           // folder Magnolia Downloader
const OUT = path.join(ROOT, 'download');
const JOBS = path.join(__dirname, process.platform === 'win32' ? 'jobs-pc.json' : 'jobs-nas.json');   // PC & NAS pakai folder yang sama -> antrian dipisah
const PY = process.env.PY || (process.platform === 'win32' ? 'py' : 'python3');
const MAXJALAN = 2;                                               // download paralel
const VIDEO = /\.(mp4|mov|webm|mkv|m4v)$/i, AUDIO = /\.(mp3|m4a|aac|ogg|opus|wav|flac)$/i, IMG = /\.(jpe?g|png|webp|gif|heic)$/i;
const TIPE = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8', '.srt': 'text/plain; charset=utf-8' };
const TMP = path.join(OUT, '.tmp');                               // audio sementara buat transkrip
// model Whisper disimpan di folder project (NAS) biar nggak download ulang tiap container dibuat ulang
if (process.platform !== 'win32' && !process.env.HF_HOME) process.env.HF_HOME = path.join(ROOT, '.cache', 'hf');
const namaAman = s => String(s || 'tanpa judul').replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 70) || 'tanpa judul';
fs.mkdirSync(OUT, { recursive: true });

let jobs = []; try { jobs = JSON.parse(fs.readFileSync(JOBS, 'utf8')); } catch {}
for (const j of jobs) if (/antri|jalan|info/.test(j.status)) { j.status = 'gagal'; j.pesan = 'Server sempat mati, coba ulang.'; }
const save = () => { jobs = jobs.slice(-60); try { fs.writeFileSync(JOBS, JSON.stringify(jobs, null, 1)); } catch {} };
const proses = {};                                                // id job -> child process (buat batal)

function platform(u) {
  let h = ''; try { h = new URL(u).hostname.replace(/^www\.|^m\./, ''); } catch {}
  if (/instagram\.com|instagr\.am/.test(h)) return 'Instagram';
  if (/youtube\.com|youtu\.be/.test(h)) return 'YouTube';
  if (/tiktok\.com/.test(h)) return 'TikTok';
  if (/(^|\.)x\.com|twitter\.com/.test(h)) return 'X';
  if (/pinterest\.|pin\.it/.test(h)) return 'Pinterest';
  if (/facebook\.com|fb\.watch/.test(h)) return 'Facebook';
  return 'Lainnya';
}
const isUrl = s => { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } };
// cookies login (opsional; X wajib, IG kadang): file .txt di folder cookies/ — boleh lebih dari satu, dipilih sesuai situs
const CK = { Instagram: /insta/i, X: /twitter|(^|[^a-z])x([^a-z]|$)/i, YouTube: /youtu/i, TikTok: /tiktok/i, Pinterest: /pinterest/i, Facebook: /facebook/i };
function cookieFile(pl) { const d = path.join(__dirname, 'cookies'); try { const L = fs.readdirSync(d).filter(x => /\.txt$/i.test(x)); const f = (pl && CK[pl] && L.find(x => CK[pl].test(x))) || L.find(x => /^cookies\.txt$/i.test(x)); return f ? path.join(d, f) : null; } catch { return null; } }
const ckArgs = pl => { const c = cookieFile(pl); return c ? ['--cookies', c] : []; };
const butuhLogin = pl => (pl === 'X' || pl === 'Instagram') && !cookieFile(pl) ? ` — ${pl} minta login: taruh cookies ${pl === 'X' ? 'x' : 'instagram'}.txt di folder cookies` : '';

function run(args, { onLine, timeout, job } = {}) {
  return new Promise(res => {
    const p = spawn(PY, args, { windowsHide: true });
    if (job) proses[job.id] = p;
    let out = '', err = '', buf = '';
    const t = timeout && setTimeout(() => p.kill(), timeout);
    p.stdout.on('data', d => { out += d; if (out.length > 4e6) out = out.slice(-4e6); if (onLine) { buf += d; const L = buf.split(/\r?\n/); buf = L.pop(); L.forEach(onLine); } });
    p.stderr.on('data', d => { err = (err + d).slice(-4000); if (onLine) String(d).split(/\r?\n/).forEach(onLine); });
    p.on('close', code => { clearTimeout(t); if (job) delete proses[job.id]; if (onLine && buf) onLine(buf); res({ code, out, err }); });
    p.on('error', e => { clearTimeout(t); res({ code: -1, out, err: String(e) }); });
  });
}
const pesanError = s => { const L = String(s).split(/\r?\n/).filter(l => /ERROR|error:/i.test(l)); return (L.pop() || String(s).trim().split(/\r?\n/).pop() || 'gagal').replace(/^.*?ERROR:\s*/, '').slice(0, 300); };

// file buatan Docker (root) -> samakan pemilik dengan folder project biar bisa dibuka/dihapus dari Windows
function rapikanIzin(p) {
  if (process.platform === 'win32') return;
  let own; try { own = fs.statSync(ROOT); } catch { return; }
  const jalan = q => { try { const st = fs.statSync(q); fs.chownSync(q, own.uid, own.gid); fs.chmodSync(q, st.isDirectory() ? 0o777 : 0o666); if (st.isDirectory()) fs.readdirSync(q).forEach(f => jalan(path.join(q, f))); } catch {} };
  jalan(p);
}

// ---------- cek link: judul, thumbnail, durasi, kualitas yang ada ----------
async function info(url) {
  const r = await run(['-m', 'yt_dlp', '-J', '--no-playlist', '--no-warnings', '--flat-playlist', ...ckArgs(platform(url)), url], { timeout: 90e3 });
  if (r.code === 0) {
    let d; try { d = JSON.parse(r.out); } catch { d = null; }
    if (d) {
      const E = d.entries ? d.entries.filter(Boolean) : null, x = E && E[0] && !d.thumbnail ? E[0] : d;
      const F = (d.formats || (x && x.formats) || []);
      // resolusi yang tersedia (sisi terpendek: video vertikal 1080x1920 = 1080p)
      const tinggi = [...new Set(F.filter(f => f.vcodec && f.vcodec !== 'none' && f.height).map(f => f.width ? Math.min(f.width, f.height) : f.height))].sort((a, b) => b - a);
      const gambar = !tinggi.length && F.length && F.every(f => /jpe?g|png|webp/.test(f.ext || ''));
      return { ok: 1, url, platform: platform(url), judul: d.title || d.description || x.title || '', akun: d.uploader || d.channel || d.uploader_id || x.uploader || '',
        thumb: d.thumbnail || x.thumbnail || (d.thumbnails && d.thumbnails.slice(-1)[0] && d.thumbnails.slice(-1)[0].url) || '', durasi: d.duration || x.duration || 0,
        tinggi, jumlah: E ? E.length : 1, tipe: gambar ? 'foto' : 'video' };
    }
  }
  // bukan video (pin gambar, post foto IG, tweet foto) -> gallery-dl
  const g = await run(['-m', 'gallery_dl', '-g', ...ckArgs(platform(url)), url], { timeout: 90e3 });
  const U = g.out.split(/\r?\n/).map(s => s.trim().replace(/^\|\s*/, '')).filter(s => /^https?:/.test(s));
  if (U.length) return { ok: 1, url, platform: platform(url), judul: '', akun: '', thumb: U[0], durasi: 0, tinggi: [], jumlah: U.length, tipe: 'foto' };
  return { ok: 0, url, platform: platform(url), error: pesanError(r.err || g.err) + butuhLogin(platform(url)) };
}

// ---------- download ----------
// kualitas: 'best' = otomatis H.264 (aman Premiere/HP, maks ~1080p), angka = resolusi persis (sisi terpendek, 2160 = 4K), 'max' = paling tinggi
// "res" di yt-dlp = sisi terpendek, jadi video vertikal 1080x1920 tetap dihitung 1080p
function argsVideo(k) {
  const sort = k === 'max' ? 'res,fps,vcodec:h264,acodec:m4a'
    : /^\d+$/.test(k) ? `res:${k},vcodec:h264,fps,acodec:m4a`        // >1080 di YouTube biasanya VP9/AV1 (nggak ada H.264)
    : 'vcodec:h264,res,acodec:m4a';
  return ['-f', 'bv*+ba/b', '-S', sort, '--merge-output-format', 'mp4'];
}
async function jalankan(job) {
  job.status = 'jalan'; job.persen = 0; job.tahap = 'mulai'; job.file = []; save();
  // download/<Platform>/<Video|Audio|Gambar>/
  const sub = k => { const d = path.join(OUT, job.platform, k); fs.mkdirSync(d, { recursive: true }); return d; };
  const rel = f => path.relative(OUT, f).split(path.sep).join('/');
  const dir = sub(job.mode === 'audio' ? 'Audio' : job.mode === 'foto' ? 'Gambar' : job.mode === 'transkrip' ? 'Transkrip' : 'Video');
  let r;
  if (job.mode === 'transkrip') r = await transkrip(job, dir, rel);
  else if (job.mode === 'foto') {
    job.tahap = 'download foto';
    r = await run(['-m', 'gallery_dl', '-D', dir, ...ckArgs(job.platform), job.url], { job, onLine: l => { l = l.trim().replace(/^#\s*/, ''); if (l && fs.existsSync(l)) { job.file.push(l); job.tahap = job.file.length + ' file'; } } });
    // post campuran (foto + video): video-nya dipindah ke folder Video
    job.file = job.file.map(f => { if (!VIDEO.test(f)) return rel(f); const t = path.join(sub('Video'), path.basename(f)); try { fs.renameSync(f, t); return rel(t); } catch { return rel(f); } });
    if (!job.file.length && r.code === 0) job.pesan = 'Semua file sudah pernah di-download.';
  } else {
    const a = ['-m', 'yt_dlp', '--no-playlist', '--windows-filenames', '--no-mtime', '--no-warnings', '--color', 'no_color', '--newline', '--progress',
      '--progress-template', 'download:PRG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
      '--print', 'after_move:FILE|%(filepath)s', '--no-simulate', '--write-thumbnail', '--convert-thumbnails', 'jpg',
      '-o', path.join(dir, '%(title).70B [%(id)s].%(ext)s'), '-o', 'thumbnail:' + path.join(dir, '%(title).70B [%(id)s].%(ext)s'),
      ...ckArgs(job.platform), ...(job.mode === 'audio' ? ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0'] : argsVideo(job.kualitas)), job.url];
    let stream = 0, last = 0;
    r = await run(a, { job, onLine: l => {
      let m = /^PRG\|\s*([\d.]+)%\|([^|]*)\|(.*)$/.exec(l.trim());
      if (m) { const p = +m[1]; if (p < last - 20) stream++; last = p; job.persen = p; job.speed = m[2].trim(); job.eta = m[3].trim(); job.tahap = job.mode === 'audio' ? 'audio' : stream ? 'download audio' : 'download video'; return; }
      if (/^\[(Merger|VideoConvertor|ExtractAudio|FixupM3u8|VideoRemuxer)\]/.test(l)) { job.tahap = /ExtractAudio/.test(l) ? 'convert mp3' : 'gabung'; job.persen = 100; }
      m = /^FILE\|(.+)$/.exec(l.trim()); if (m) job.file.push(rel(m[1]));
    } });
  }
  delete proses[job.id];
  if (job.status === 'batal') return save();
  rapikanIzin(path.join(OUT, job.platform));
  if (r.code === 0 || job.file.length) { job.status = 'selesai'; job.persen = 100; job.tahap = ''; }
  else { job.status = 'gagal'; job.pesan = pesanError(r.err) + butuhLogin(job.platform); }
  job.selesai = new Date().toISOString(); save();
}
function antrikan() {
  const J = jobs.filter(j => j.status === 'jalan');
  let slot = MAXJALAN - J.length, whisper = J.some(j => j.mode === 'transkrip');   // Whisper berat -> cuma 1 transkrip sekaligus
  for (const j of jobs.filter(j => j.status === 'antri')) {
    if (slot <= 0) break;
    if (j.mode === 'transkrip') { if (whisper) continue; whisper = true; }
    slot--; jalankan(j).catch(e => { j.status = 'gagal'; j.pesan = String(e.message || e); save(); }).finally(antrikan);
  }
}

// ---------- transkrip ----------
// subtitle .srt -> teks biasa (auto-caption YouTube sering ngulang baris, dibuang)
// Subtitle otomatis YouTube = "teks berjalan": tiap baris muncul 2-3x (pas masuk, lalu naik ke atas) + cue 10 ms buat transisi.
// Dirapihin: cue super pendek dibuang, dan tiap cue cuma ambil baris yang belum pernah keluar -> SRT bersih, tanpa ulangan.
function rapikanSrt(srt) {
  const C = [], baru = [], L = srt.replace(/\r/g, '').split('\n');
  const t = (h, mi, s, ms) => +h * 3600 + +mi * 60 + +s + +ms / 1000;
  // dibaca per baris (bukan per blok): di subtitle otomatis kadang ada baris kosong di antara waktu dan teks
  for (let i = 0; i < L.length; i++) {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)/.exec(L[i]);
    if (m) { C.push({ a: t(m[1], m[2], m[3], m[4]), z: t(m[5], m[6], m[7], m[8]), waktu: L[i].trim(), baris: [] }); continue; }
    const s = L[i].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!s || !C.length) continue;
    if (/^\d+$/.test(s) && /-->/.test(L[i + 1] || '')) continue;      // nomor urut cue
    C[C.length - 1].baris.push(s);
  }
  const sudah = [];
  for (const c of C) {
    if (c.z - c.a < 0.1) continue;
    const n = c.baris.filter(l => !sudah.slice(-4).includes(l));
    if (!n.length) continue;
    sudah.push(...n); baru.push({ waktu: c.waktu, teks: n.join('\n') });
  }
  return baru.map((c, i) => `${i + 1}\n${c.waktu}\n${c.teks}\n`).join('\n');
}
function srtKeTeks(srt) {
  const out = [];
  for (const b of srt.replace(/\r/g, '').split(/\n\s*\n/)) {
    const t = b.split('\n').filter(l => l && !/^\d+$/.test(l.trim()) && !/-->/.test(l)).join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (t && t !== out[out.length - 1]) out.push(t);
  }
  const para = []; let cur = '';
  for (const t of out) { cur = (cur + ' ' + t).trim(); if (cur.length > 400 && /[.?!]$/.test(cur)) { para.push(cur); cur = ''; } }
  if (cur) para.push(cur);
  return para.join('\n\n') + '\n';
}
async function whisper(job, src, base) {
  job.tahap = 'transkrip (Whisper)'; job.persen = 0; save();
  return run(['-u', path.join(__dirname, 'transcribe.py'), src, base, job.bahasa || 'auto'], { job, onLine: l => {
    let m = /^PRG\|([\d.]+)\|(.*)$/.exec(l.trim()); if (m) { job.persen = +m[1]; job.tahap = m[2] === 'transkrip' ? 'transkrip (Whisper)' : m[2]; job.speed = ''; job.eta = ''; return; }
    m = /^LANG\|(\w+)/.exec(l.trim()); if (m) job.bahasaDeteksi = m[1];
  } });
}
async function transkrip(job, dir, rel) {
  fs.mkdirSync(TMP, { recursive: true });
  let base, src, tmp = null, r;
  if (job.sumber) {                                               // file yang sudah ada di download/
    src = safeJoin(OUT, job.sumber); if (!src || !fs.existsSync(src)) return { code: 1, err: 'File sumber nggak ada lagi.' };
    base = path.join(dir, path.parse(src).name);
  } else {
    // 1) YouTube: kalau ada subtitle (manual / auto bahasa asli) -> ambil itu, jauh lebih cepat dari Whisper
    if (job.platform === 'YouTube') {
      job.tahap = 'cek subtitle'; save();
      const i = await run(['-m', 'yt_dlp', '-J', '--no-playlist', '--no-warnings', ...ckArgs(job.platform), job.url], { timeout: 90e3 });
      let d = null; try { d = JSON.parse(i.out); } catch {}
      if (d) {
        base = path.join(dir, namaAman(d.title) + ` [${d.id}]`); job.judul = job.judul || d.title;
        const L = job.bahasa && job.bahasa !== 'auto' ? job.bahasa : String(d.language || '').split('-')[0];
        const man = Object.keys(d.subtitles || {}).filter(k => k !== 'live_chat'), oto = Object.keys(d.automatic_captions || {});
        let key = L && man.find(k => k === L || k.startsWith(L + '-')), auto = false;
        if (!key && L) { key = oto.find(k => k === L + '-orig') || oto.find(k => k === L); auto = !!key; }
        if (!key && !L && man.length === 1) key = man[0];
        if (key) {
          job.tahap = 'ambil subtitle YouTube'; save();
          const tb = path.join(TMP, job.id);
          r = await run(['-m', 'yt_dlp', '--skip-download', '--no-playlist', '--no-warnings', auto ? '--write-auto-subs' : '--write-subs', '--sub-langs', key, '--convert-subs', 'srt', '-o', tb + '.%(ext)s', ...ckArgs(job.platform), job.url], { job });
          const f = fs.readdirSync(TMP).find(x => x.startsWith(job.id + '.') && x.endsWith('.srt'));
          if (f) {
            const srt = rapikanSrt(fs.readFileSync(path.join(TMP, f), 'utf8')); fs.rmSync(path.join(TMP, f), { force: true });
            fs.writeFileSync(base + '.srt', srt); fs.writeFileSync(base + '.txt', srtKeTeks(srt));
            job.bahasaDeteksi = key; job.sumberTeks = auto ? 'subtitle otomatis YouTube' : 'subtitle YouTube';
            job.file = [rel(base + '.txt')]; return { code: 0 };
          }
        }
      }
    }
    // 2) download audio sementara -> Whisper
    job.tahap = 'download audio'; save();
    r = await run(['-m', 'yt_dlp', '--no-playlist', '--no-warnings', '--color', 'no_color', '--newline', '--progress', '-f', 'ba/b',
      '--progress-template', 'download:PRG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
      '--print', 'after_move:FILE|%(filepath)s', '--print', 'after_move:NAMA|%(id)s|%(title)s', '--no-simulate',
      '-o', path.join(TMP, job.id + '.%(ext)s'), ...ckArgs(job.platform), job.url], { job, onLine: l => {
        let m = /^PRG\|\s*([\d.]+)%\|([^|]*)\|(.*)$/.exec(l.trim()); if (m) { job.persen = +m[1]; job.speed = m[2].trim(); job.eta = m[3].trim(); return; }
        m = /^FILE\|(.+)$/.exec(l.trim()); if (m) tmp = m[1];
        m = /^NAMA\|([^|]*)\|(.*)$/.exec(l.trim()); if (m) { base = path.join(dir, namaAman(m[2]) + ` [${m[1]}]`); job.judul = job.judul || m[2]; }
      } });
    if (!tmp || !fs.existsSync(tmp)) return r.code ? r : { code: 1, err: 'Audio nggak kedownload.' };
    src = tmp; base = base || path.join(dir, job.id);
  }
  r = await whisper(job, src, base);
  if (tmp) fs.rmSync(tmp, { force: true });
  if (r.code === 0 && fs.existsSync(base + '.txt')) { job.file = [rel(base + '.txt')]; job.sumberTeks = 'Whisper'; }
  else if (/No module named .faster_whisper/.test(r.err)) r.err = 'Whisper belum terpasang (pip install faster-whisper)';
  return r;
}

// ---------- daftar hasil ----------
function daftar() {
  const L = [];
  const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
  // satu folder: video/audio + thumbnail nama sama, sisanya gambar
  const scan = (d, rp, p) => {
    let isi; try { isi = fs.readdirSync(d); } catch { return; }
    const set = new Set(isi), pakaiThumb = new Set();
    for (const f of isi) {
      if (!VIDEO.test(f) && !AUDIO.test(f)) continue;
      const b = path.parse(f).name, th = ['.jpg', '.webp', '.png'].map(e => b + e).find(t => set.has(t));
      if (th) pakaiThumb.add(th);
      try { const st = fs.statSync(path.join(d, f)); L.push({ name: rp + f, platform: p, jenis: VIDEO.test(f) ? 'video' : 'audio', thumb: th ? rp + th : null, size: st.size, mtime: st.mtimeMs }); } catch {}
    }
    for (const f of isi) if (IMG.test(f) && !pakaiThumb.has(f)) try { const st = fs.statSync(path.join(d, f)); L.push({ name: rp + f, platform: p, jenis: 'foto', thumb: rp + f, size: st.size, mtime: st.mtimeMs }); } catch {}
    // transkrip: .txt (+ .srt nama sama), cuplikan awal buat preview
    for (const f of isi) if (/\.txt$/i.test(f)) try {
      const fp = path.join(d, f), st = fs.statSync(fp), b = Buffer.alloc(Math.min(st.size, 600)), fd = fs.openSync(fp, 'r'); fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd);
      const srt = f.replace(/\.txt$/i, '.srt');
      L.push({ name: rp + f, platform: p, jenis: 'transkrip', srt: set.has(srt) ? rp + srt : null, cuplikan: b.toString('utf8').replace(/�+$/, ''), size: st.size, mtime: st.mtimeMs });
    } catch {}
  };
  for (const p of fs.readdirSync(OUT)) {
    if (p.startsWith('.')) continue;
    const d = path.join(OUT, p); if (!isDir(d)) continue;
    scan(d, p + '/', p);
    for (const k of fs.readdirSync(d)) if (isDir(path.join(d, k))) scan(path.join(d, k), p + '/' + k + '/', p);
  }
  return L.sort((a, b) => b.mtime - a.mtime);
}

// ---------- http ----------
const safeJoin = (base, name) => { const p = path.resolve(base, name); return p.startsWith(base + path.sep) ? p : null; };
function sendFile(req, res, f, unduh) {
  let st; try { st = fs.statSync(f); if (!st.isFile()) throw 0; } catch { res.writeHead(404); return res.end('404'); }
  const ty = TIPE[path.extname(f).toLowerCase()] || 'application/octet-stream';
  const H = { 'Content-Type': ty, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
  if (unduh) H['Content-Disposition'] = "attachment; filename*=UTF-8''" + encodeURIComponent(path.basename(f));
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) { const s = m[1] ? +m[1] : st.size - +m[2], e = m[1] && m[2] ? +m[2] : st.size - 1;
    if (s >= st.size || s < 0) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
    res.writeHead(206, { ...H, 'Content-Range': `bytes ${s}-${e}/${st.size}`, 'Content-Length': e - s + 1 }); return fs.createReadStream(f, { start: s, end: e }).pipe(res); }
  res.writeHead(200, { ...H, 'Content-Length': st.size }); fs.createReadStream(f).pipe(res);
}
const body = req => new Promise(ok => { let b = ''; req.on('data', d => { b += d; if (b.length > 1e6) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch { ok({}); } }); });

// Login: password di file akses.txt (TIDAK ikut ke GitHub). File nggak ada / kosong = tanpa login.
const crypto = require('crypto'), AKSES = path.join(ROOT, 'akses.txt');
const sandi = () => { try { return fs.readFileSync(AKSES, 'utf8').trim(); } catch { return ''; } };
const tokenDari = s => crypto.createHash('sha256').update('magnolia|' + s).digest('hex');
const kukis = req => Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).filter(x => x.includes('=')).map(x => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; }));
const gagalLogin = {};                                            // ip -> [jumlah salah, waktu] (rem tebak-tebakan password)
const ipDari = req => String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
const sudahLogin = req => { const s = sandi(); if (!s) return true; const t = kukis(req).mg || '', ok = tokenDari(s);
  return t.length === ok.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(ok)); };

function handle(req, res) {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  const json = (o, c = 200) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (p === '/api/login' && req.method === 'POST') { body(req).then(d => {
    const ip = ipDari(req), g = gagalLogin[ip] || [0, 0], s = sandi();
    if (g[0] >= 5 && Date.now() - g[1] < 60e3) return json({ ok: 0, error: 'Kebanyakan salah, tunggu 1 menit.' }, 429);
    if (!s || String(d.pass || '').trim() === s) { delete gagalLogin[ip];
      res.setHeader('Set-Cookie', `mg=${tokenDari(s)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`); return json({ ok: 1 }); }
    gagalLogin[ip] = [g[0] + 1, Date.now()]; json({ ok: 0, error: 'Password salah.' }, 401); }); return true; }
  if (p === '/api/logout' && req.method === 'POST') { res.setHeader('Set-Cookie', 'mg=; Path=/; Max-Age=0'); json({ ok: 1 }); return true; }
  if ((p.startsWith('/api/') || /^\/(f|unduh)\//.test(p)) && !sudahLogin(req)) { json({ error: 'login', login: 1 }, 401); return true; }
  if (p === '/') { sendFile(req, res, path.join(__dirname, 'index.html')); return true; }
  { const m = /^\/(logo\.svg|icon-192\.png|icon-512\.png|manifest\.webmanifest|sw\.js)$/.exec(p); if (m) { sendFile(req, res, path.join(__dirname, 'app', m[1])); return true; } }
  if (p === '/api/jobs') { json(jobs.slice(-40).reverse()); return true; }
  if (p === '/api/files') { json(daftar()); return true; }
  if (p === '/api/tailscale') { json(ts); return true; }
  if (p === '/api/status') { json({ cookies: Object.keys(CK).filter(k => cookieFile(k)), folder: OUT, nas: process.platform !== 'win32' }); return true; }
  if (p === '/api/info' && req.method === 'POST') { body(req).then(async d => { const url = String(d.url || '').trim(); if (!isUrl(url)) return json({ ok: 0, error: 'Itu bukan link.' }, 400); json(await info(url)); }); return true; }
  if (p === '/api/download' && req.method === 'POST') {
    body(req).then(d => {
      const mode = ['video', 'audio', 'foto', 'transkrip'].includes(d.mode) ? d.mode : 'video', kualitas = /^(best|max|\d{3,4})$/.test(d.kualitas) ? d.kualitas : 'best';
      const bahasa = /^(auto|[a-z]{2})$/.test(d.bahasa) ? d.bahasa : 'auto';
      // transkrip file yang sudah ada di download/
      if (d.file) {
        const f = safeJoin(OUT, String(d.file)); if (!f || !fs.existsSync(f) || !(VIDEO.test(f) || AUDIO.test(f))) return json({ error: 'File nggak ada / bukan video-audio.' }, 400);
        const job = { id: Date.now().toString(36), url: '', sumber: String(d.file), platform: String(d.file).split('/')[0], mode: 'transkrip', bahasa, judul: path.parse(f).name.replace(/\s*\[[^\]]+\]$/, ''), thumb: '', status: 'antri', dibuat: new Date().toISOString() };
        jobs.push(job); save(); antrikan(); return json({ ok: 1, jobs: [job] });
      }
      const urls = (Array.isArray(d.urls) ? d.urls : [d.url]).map(s => String(s || '').trim()).filter(isUrl);
      if (!urls.length) return json({ error: 'Tempel link dulu.' }, 400);
      const baru = urls.slice(0, 50).map((url, i) => ({ id: Date.now().toString(36) + i, url, platform: platform(url), mode, kualitas, bahasa,
        judul: d.urls ? '' : String(d.judul || '').slice(0, 200), thumb: d.urls ? '' : String(d.thumb || ''), status: 'antri', dibuat: new Date().toISOString() }));
      jobs.push(...baru); save(); antrikan(); json({ ok: 1, jobs: baru });
    }); return true;
  }
  if (p === '/api/batal' && req.method === 'POST') { body(req).then(d => { const j = jobs.find(x => x.id === d.id); if (j && /antri|jalan/.test(j.status)) { j.status = 'batal'; if (proses[j.id]) proses[j.id].kill(); save(); } json({ ok: 1 }); }); return true; }
  if (p === '/api/ulang' && req.method === 'POST') { body(req).then(d => { const j = jobs.find(x => x.id === d.id); if (j && /gagal|batal/.test(j.status)) { Object.assign(j, { status: 'antri', pesan: '', persen: 0 }); save(); antrikan(); } json({ ok: 1 }); }); return true; }
  if (p === '/api/hapusjob' && req.method === 'POST') { body(req).then(d => { jobs = jobs.filter(x => x.id !== d.id || /jalan/.test(x.status)); save(); json({ ok: 1 }); }); return true; }
  if (p === '/api/bersih' && req.method === 'POST') { jobs = jobs.filter(x => /antri|jalan/.test(x.status)); save(); json({ ok: 1 }); return true; }
  // hapus 1 file ({file}) atau banyak ({files:[...]}) — ikut hapus thumbnail / .srt pasangannya
  if (p === '/api/hapus' && req.method === 'POST') {
    body(req).then(d => {
      const L = (Array.isArray(d.files) ? d.files : [d.file]).map(x => safeJoin(OUT, String(x || ''))).filter(f => f && fs.existsSync(f));
      if (!L.length) return json({ error: 'file nggak ada' }, 404);
      for (const f of L) {
        fs.rmSync(f, { force: true });
        const pas = /\.txt$/i.test(f) ? ['.srt'] : IMG.test(f) ? [] : ['.jpg', '.webp', '.png'];
        for (const e of pas) fs.rmSync(f.replace(/\.[^.\\/]+$/, e), { force: true });
      }
      json({ ok: 1, dihapus: L.length });
    }); return true;
  }
  // Docker restart: unless-stopped -> nyala lagi pakai kode terbaru (dipakai habis update kode). Nunggu kalau ada yang lagi jalan.
  if (p === '/api/restart' && req.method === 'POST') { const sibuk = jobs.filter(j => j.status === 'jalan').length; json({ ok: sibuk ? 0 : 1, sibuk }); if (!sibuk) setTimeout(() => process.exit(0), 300); return true; }
  if (p === '/api/buka' && req.method === 'POST') { if (process.platform === 'win32') spawn('explorer.exe', [OUT], { detached: true }); json({ ok: process.platform === 'win32' ? 1 : 0 }); return true; }
  // thumbnail dari situs aslinya (lewat server: banyak CDN nolak di-embed langsung)
  if (p === '/api/thumb') {
    const t = u.searchParams.get('u'); if (!isUrl(t || '')) { res.writeHead(400); res.end(); return true; }
    fetch(t, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: new URL(t).origin + '/' }, signal: AbortSignal.timeout(15e3) })
      .then(async r => { const ty = r.headers.get('content-type') || ''; if (!r.ok || !/^image\//.test(ty)) throw 0; res.writeHead(200, { 'Content-Type': ty, 'Cache-Control': 'max-age=86400' }); res.end(Buffer.from(await r.arrayBuffer())); })
      .catch(() => { res.writeHead(404); res.end(); });
    return true;
  }
  let m = /^\/(f|unduh)\/(.+)$/.exec(p);
  if (m) { const f = safeJoin(OUT, decodeURIComponent(m[2])); if (!f) { res.writeHead(400); res.end(); } else sendFile(req, res, f, m[1] === 'unduh'); return true; }
  res.writeHead(404); res.end('404'); return true;
}
const PORT = +process.env.PORT || 4322;
http.createServer(handle).listen(PORT, process.env.HOST || '0.0.0.0', () => console.log(`Magnolia Downloader: http://localhost:${PORT}\nHasil: ${OUT}`));
// di NAS/Docker: update yt-dlp + gallery-dl tiap nyala (situs sering ganti format) + pastikan Whisper (transkrip) terpasang
if (process.platform !== 'win32') run(['-m', 'pip', 'install', '-q', '-U', '--break-system-packages', 'yt-dlp[default,curl-cffi]', 'gallery-dl'])
  .then(() => run(['-m', 'pip', 'install', '-q', '--break-system-packages', 'faster-whisper'])).then(r => console.log('update downloader + whisper selesai', r.code, r.err.slice(-300)));
fs.rmSync(TMP, { recursive: true, force: true });                // sisa audio sementara dari sesi sebelumnya
// ---------- TAILSCALE: akses dari luar kantor (HP/laptop di jaringan lain), privat buat device di tailnet ----------
// binary Linux di .tailscale/bin, state (kunci login) di .tailscale/state — RAHASIA, sudah di .gitignore. Hostname: magnolia -> http://magnolia
const TSDIR = path.join(ROOT, '.tailscale'), TSBIN = path.join(TSDIR, 'bin'), TSSOCK = '/tmp/magnolia-ts.sock';
let ts = { status: 'tidak dipasang', login: '', ip: '', nama: '' };
const tsc = (args, onLine) => new Promise(res => {
  const p = spawn(path.join(TSBIN, 'tailscale'), ['--socket=' + TSSOCK, ...args]); let out = '';
  const h = d => { out = (out + d).slice(-20000); if (onLine) onLine(String(d)); };
  p.stdout.on('data', h); p.stderr.on('data', h); p.on('close', code => res({ code, out })); p.on('error', e => res({ code: -1, out: String(e) }));
});
async function tsCek() {
  const r = await tsc(['status', '--json', '--peers=false']);
  try { const s = JSON.parse(r.out.slice(r.out.indexOf('{'))); ts.ip = (s.Self && s.Self.TailscaleIPs || [])[0] || ''; ts.nama = s.Self ? String(s.Self.DNSName || '').replace(/\.$/, '') : '';
    ts.status = s.BackendState === 'Running' ? 'jalan' : s.BackendState === 'NeedsLogin' ? 'perlu login' : String(s.BackendState || '?'); } catch {}
}
async function mulaiTailscale() {
  if (process.platform === 'win32' || !fs.existsSync(path.join(TSBIN, 'tailscaled'))) return;
  for (const b of ['tailscale', 'tailscaled']) try { fs.chmodSync(path.join(TSBIN, b), 0o755); } catch {}
  fs.mkdirSync(path.join(TSDIR, 'state'), { recursive: true });
  ts.status = 'nyalain';
  const d = spawn(path.join(TSBIN, 'tailscaled'), ['--tun=userspace-networking', '--socket=' + TSSOCK, '--statedir=' + path.join(TSDIR, 'state')], { stdio: 'ignore' });
  d.on('exit', c => { ts.status = 'mati (kode ' + c + ')'; });
  await new Promise(r => setTimeout(r, 4000));
  // belum login -> link login muncul di /api/tailscale
  // login gagal / batal -> ulang lagi biar selalu ada link login yang hidup
  const naik = () => tsc(['up', '--hostname=magnolia', '--timeout=0'], l => { const m = /https:\/\/login\.tailscale\.com\/\S+/.exec(l); if (m) { ts.login = m[0]; ts.status = 'perlu login'; } })
    .then(async () => { await tsCek(); if (ts.status !== 'jalan') { await new Promise(r => setTimeout(r, 5000)); return naik(); } });
  naik().then(async () => { ts.login = ''; await tsCek();
      // Funnel = link https publik (orang luar cukup buka browser, nggak perlu install Tailscale). App tetap dikunci password (akses.txt).
      await tsc(['serve', '--bg', '--http=80', 'http://127.0.0.1:' + PORT]);           // http://magnolia (device yang ada Tailscale)
      ts.funnel = 'nyalain';
      // kalau Funnel/HTTPS belum diizinkan di tailnet, perintah ini nunggu sambil ngasih link izin
      const f = await tsc(['funnel', '--bg', 'http://127.0.0.1:' + PORT], l => { const m = /https:\/\/login\.tailscale\.com\/\S+/.exec(l); if (m) { ts.funnelIzin = m[0]; ts.funnel = 'perlu diizinkan'; } });
      await tsCek();
      if (f.code === 0) { ts.funnel = 'aktif'; ts.funnelIzin = ''; ts.url = ts.nama ? 'https://' + ts.nama : ''; }
      else ts.funnel = 'gagal: ' + f.out.trim().split('\n').pop().slice(0, 200); });
  setInterval(tsCek, 30e3); setTimeout(tsCek, 8000);
}
mulaiTailscale().catch(e => { ts.status = 'gagal: ' + e.message; });
process.on('uncaughtException', e => console.log('ERROR (server tetap jalan):', e && e.stack || e));
process.on('unhandledRejection', e => console.log('ERROR promise:', e && e.stack || e));
