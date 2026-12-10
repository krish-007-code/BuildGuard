# Stage 1: Build Frontend SPA (React + Three.js + Vite 8 requires glibc + Node >=20.19/22)
FROM node:22-slim AS frontend-builder
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Python 3.12 Debian Bookworm (glibc 2.36 for manylinux_2_35 Open3D wheels)
FROM python:3.12-slim-bookworm AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OPEN3D_CPU_RENDERING=true \
    PORT=10000 \
    FRONTEND_DIST_DIR=/app/frontend_dist \
    STORAGE_DIR=/app/storage \
    DATABASE_URL=sqlite:////app/storage/buildguard.db

# Runtime shared libraries required by Open3D (libusb-1.0-0, libgl1, libgomp1), IfcOpenShell/OCCT & headless OpenCV
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libegl1 \
    libgles2 \
    libusb-1.0-0 \
    libgomp1 \
    libglib2.0-0 \
    libx11-6 \
    libxext6 \
    libxrender1 \
    libsm6 \
    libice6 \
    libxcb1 \
    libfontconfig1 \
    fonts-dejavu-core \
    fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

COPY backend/ ./
COPY --from=frontend-builder /build/frontend/dist /app/frontend_dist

RUN mkdir -p /app/storage/ifc /app/storage/scans /app/storage/photos /app/storage/reports /app/storage/thumbnails /app/storage/octrees && \
    python -c "from app.main import app; print('RUNTIME_IMPORTS_OK')"

EXPOSE 10000

CMD ["sh", "-c", "mkdir -p /app/storage && alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-10000} --log-level info"]
