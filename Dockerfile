# Stage 1: Build Frontend SPA (React + Three.js + Vite 8 requires glibc + Node >=20.19/22)
FROM node:22-slim AS frontend-builder
WORKDIR /build/frontend
COPY frontend/package.json ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Python 3.12 Debian Bookworm (glibc 2.36 for manylinux_2_35 Open3D wheels)
FROM python:3.12-slim-bookworm AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=10000 \
    FRONTEND_DIST_DIR=/app/frontend_dist \
    STORAGE_DIR=/app/storage \
    DATABASE_URL=sqlite:////app/storage/buildguard.db

# Native runtime libraries required by Open3D & headless OpenCV
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libegl1 \
    libx11-6 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

COPY backend/ ./
COPY --from=frontend-builder /build/frontend/dist /app/frontend_dist

RUN mkdir -p /app/storage/ifc /app/storage/scans /app/storage/photos /app/storage/reports /app/storage/thumbnails /app/storage/octrees

EXPOSE 10000

CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-10000}"]
