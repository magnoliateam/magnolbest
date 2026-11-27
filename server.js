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
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json' };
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
      const tinggi = [...new Set(F.filter(f => f.vcodec && f.vcodec !== 'none' && f.height).map(f => f.height))].sort((a, b) => b - a);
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
function argsVideo(k) {
  const sort = k === 'max' ? 'res,fps,vcodec,acodec:m4a' : 'vcodec:h264,res' + (/^\d+$/.test(k) ? ':' + k : '') + ',acodec:m4a';   // default H.264 = aman buat Premiere/HP
  return ['-f', 'bv*+ba/b', '-S', sort, '--merge-output-format', 'mp4'];
}
async function jalankan(job) {
  job.status = 'jalan'; job.persen = 0; job.tahap = 'mulai'; job.file = []; save();
  // download/<Platform>/<Video|Audio|Gambar>/
  const sub = k => { const d = path.join(OUT, job.platform, k); fs.mkdirSync(d, { recursive: true }); return d; };
  const rel = f => path.relative(OUT, f).split(path.sep).join('/');
  const dir = sub(job.mode === 'audio' ? 'Audio' : job.mode === 'foto' ? 'Gambar' : 'Video');
  let r;
  if (job.mode === 'foto') {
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
  const jalan = jobs.filter(j => j.status === 'jalan').length;
  for (const j of jobs.filter(j => j.status === 'antri').slice(0, Math.max(0, MAXJALAN - jalan))) jalankan(j).catch(e => { j.status = 'gagal'; j.pesan = String(e.message || e); save(); }).finally(antrikan);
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
  };
  for (const p of fs.readdirSync(OUT)) {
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

function handle(req, res) {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  const json = (o, c = 200) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (p === '/') { sendFile(req, res, path.join(__dirname, 'index.html')); return true; }
  { const m = /^\/(logo\.svg|icon-192\.png|icon-512\.png|manifest\.webmanifest|sw\.js)$/.exec(p); if (m) { sendFile(req, res, path.join(__dirname, 'app', m[1])); return true; } }
  if (p === '/api/jobs') { json(jobs.slice(-40).reverse()); return true; }
  if (p === '/api/files') { json(daftar()); return true; }
  if (p === '/api/status') { json({ cookies: Object.keys(CK).filter(k => cookieFile(k)), folder: OUT, nas: process.platform !== 'win32' }); return true; }
  if (p === '/api/info' && req.method === 'POST') { body(req).then(async d => { const url = String(d.url || '').trim(); if (!isUrl(url)) return json({ ok: 0, error: 'Itu bukan link.' }, 400); json(await info(url)); }); return true; }
  if (p === '/api/download' && req.method === 'POST') {
    body(req).then(d => {
      const urls = (Array.isArray(d.urls) ? d.urls : [d.url]).map(s => String(s || '').trim()).filter(isUrl);
      if (!urls.length) return json({ error: 'Tempel link dulu.' }, 400);
      const mode = ['video', 'audio', 'foto'].includes(d.mode) ? d.mode : 'video', kualitas = /^(best|max|\d{3,4})$/.test(d.kualitas) ? d.kualitas : 'best';
      const baru = urls.slice(0, 50).map((url, i) => ({ id: Date.now().toString(36) + i, url, platform: platform(url), mode: d.urls ? (platform(url) === 'Pinterest' && mode === 'video' ? 'video' : mode) : mode, kualitas,
        judul: d.urls ? '' : String(d.judul || '').slice(0, 200), thumb: d.urls ? '' : String(d.thumb || ''), status: 'antri', dibuat: new Date().toISOString() }));
      jobs.push(...baru); save(); antrikan(); json({ ok: 1, jobs: baru });
    }); return true;
  }
  if (p === '/api/batal' && req.method === 'POST') { body(req).then(d => { const j = jobs.find(x => x.id === d.id); if (j && /antri|jalan/.test(j.status)) { j.status = 'batal'; if (proses[j.id]) proses[j.id].kill(); save(); } json({ ok: 1 }); }); return true; }
  if (p === '/api/ulang' && req.method === 'POST') { body(req).then(d => { const j = jobs.find(x => x.id === d.id); if (j && /gagal|batal/.test(j.status)) { Object.assign(j, { status: 'antri', pesan: '', persen: 0 }); save(); antrikan(); } json({ ok: 1 }); }); return true; }
  if (p === '/api/hapusjob' && req.method === 'POST') { body(req).then(d => { jobs = jobs.filter(x => x.id !== d.id || /jalan/.test(x.status)); save(); json({ ok: 1 }); }); return true; }
  if (p === '/api/bersih' && req.method === 'POST') { jobs = jobs.filter(x => /antri|jalan/.test(x.status)); save(); json({ ok: 1 }); return true; }
  if (p === '/api/hapus' && req.method === 'POST') {
    body(req).then(d => { const f = safeJoin(OUT, String(d.file || '')); if (!f || !fs.existsSync(f)) return json({ error: 'file nggak ada' }, 404);
      fs.rmSync(f, { force: true }); if (!IMG.test(f)) for (const e of ['.jpg', '.webp', '.png']) fs.rmSync(f.replace(/\.[^.\\/]+$/, e), { force: true });
      json({ ok: 1 }); }); return true;
  }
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
// di NAS/Docker: update yt-dlp + gallery-dl tiap nyala (situs sering ganti format)
if (process.platform !== 'win32') run(['-m', 'pip', 'install', '-q', '-U', '--break-system-packages', 'yt-dlp[default,curl-cffi]', 'gallery-dl']).then(r => console.log('update downloader selesai', r.code));
process.on('uncaughtException', e => console.log('ERROR (server tetap jalan):', e && e.stack || e));
process.on('unhandledRejection', e => console.log('ERROR promise:', e && e.stack || e));
