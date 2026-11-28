# Transkrip audio/video -> .txt + .srt pakai faster-whisper (offline, CPU).
# Pakai: python transcribe.py <file input> <output tanpa ekstensi> [bahasa: auto|id|en|...]
# Output ke stdout: "PRG|<persen>", "LANG|<kode>", "FILE|<path>" (dibaca server.js)
import os, sys

src, out = sys.argv[1], sys.argv[2]
lang = (sys.argv[3] if len(sys.argv) > 3 else 'auto').strip() or 'auto'
model_name = os.environ.get('WMODEL', 'small')


def ts(t):
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f'{h:02d}:{m:02d}:{s:02d},{ms:03d}'


import subprocess
import numpy as np
from faster_whisper import WhisperModel

# audio dibaca pakai ffmpeg (16 kHz mono) — nggak bergantung PyAV yang versinya sering bentrok
print('PRG|0|baca audio', flush=True)
pcm = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', src, '-f', 's16le', '-ac', '1', '-ar', '16000', '-'],
                     stdout=subprocess.PIPE, check=True).stdout
audio = np.frombuffer(pcm, np.int16).astype(np.float32) / 32768.0
if not len(audio):
    sys.exit('Video ini nggak ada suaranya.')

print('PRG|0|muat model ' + model_name, flush=True)
model = WhisperModel(model_name, device='cpu', compute_type='int8', cpu_threads=int(os.environ.get('WTHREADS', '4')))
segs, info = model.transcribe(audio, language=None if lang == 'auto' else lang, vad_filter=True, beam_size=5)
print(f'LANG|{info.language}', flush=True)
dur = info.duration or 0
srt, teks = [], []
for i, s in enumerate(segs, 1):
    t = s.text.strip()
    if not t:
        continue
    srt.append(f'{len(srt) + 1}\n{ts(s.start)} --> {ts(s.end)}\n{t}\n')
    teks.append(t)
    if dur:
        print(f'PRG|{min(99.9, s.end / dur * 100):.1f}|transkrip', flush=True)

# .txt: kalimat digabung, paragraf baru tiap jeda kalimat panjang (biar enak dibaca)
para, cur = [], ''
for t in teks:
    cur = (cur + ' ' + t).strip()
    if len(cur) > 400 and cur[-1:] in '.?!':
        para.append(cur)
        cur = ''
if cur:
    para.append(cur)
with open(out + '.txt', 'w', encoding='utf-8') as f:
    f.write('\n\n'.join(para) + '\n' if para else '(Tidak ada ucapan yang terdeteksi — mungkin cuma musik / tanpa suara orang.)\n')
with open(out + '.srt', 'w', encoding='utf-8') as f:
    f.write('\n'.join(srt))
print('FILE|' + out + '.txt', flush=True)
print('PRG|100|selesai', flush=True)
