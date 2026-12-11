# Production Dockerfile for TwitSticker (Node.js + Python + yt-dlp + FFmpeg)
FROM node:20-bookworm-slim

# Set environment variables
ENV NODE_ENV=production
ENV PORT=3000
ENV FFMPEG_PATH=/usr/bin/ffmpeg
ENV PYTHON_BIN=python3

# Install system dependencies: Python3, pip, ffmpeg, curl, fonts (for Pro text overlays)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    ffmpeg \
    fontconfig \
    fonts-dejavu-core \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install latest yt-dlp[default,curl-cffi] (EJS solver + browser TLS impersonation for YouTube & social sites)
ARG YTDLP_CACHE_BUST=2026-12-11-v2
RUN pip3 install --no-cache-dir --break-system-packages --upgrade "yt-dlp[default,curl-cffi]"

# Create app directory
WORKDIR /app

# Copy package manifests and install dependencies
COPY package*.json ./
RUN npm ci --only=production

# Copy application source code
COPY . .

# Expose server port
EXPOSE 3000

# Start server with capped V8 heap (leaves memory headroom for FFmpeg on 512MB RAM containers)
CMD ["node", "--max-old-space-size=300", "server.js"]

