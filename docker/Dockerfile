# Magnolia Downloader buat Synology Container Manager
# Isi: Node 20 (web), Python (yt-dlp, gallery-dl), ffmpeg (gabung video+audio, convert MP3)
FROM node:20-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive TZ=Asia/Jakarta PIP_BREAK_SYSTEM_PACKAGES=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install "yt-dlp[default,curl-cffi]" gallery-dl
ENV HOST=0.0.0.0 PORT=4322 PY=python3
# folder "Magnolia Downloader" di-mount ke /app (lihat compose.yaml)
WORKDIR /app
EXPOSE 4322
CMD ["node", "server.js"]
