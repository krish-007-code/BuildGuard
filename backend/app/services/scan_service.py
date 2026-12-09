from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import laspy
import numpy as np
import open3d as o3d


@dataclass
class LoadedScan:
    points: np.ndarray  # (N, 3) float32 world Y-up meters
    colors: np.ndarray  # (N, 3) float32 [0..1]
    bounds: dict[str, float]
    noise_sigma_mm: float


def load_point_cloud(file_path: Path) -> LoadedScan:
    """Load PLY, PCD, XYZ, or LAS/LAZ point cloud into world Y-up coordinates (meters)."""
    ext = file_path.suffix.lower()
    if ext in {".ply", ".pcd"}:
        pcd = o3d.io.read_point_cloud(file_path)
        pts = np.asarray(pcd.points, dtype=np.float32)
        if pts.shape[0] == 0:
            raise ValueError("Point cloud contains zero points")
        if pcd.has_colors():
            cols = np.asarray(pcd.colors, dtype=np.float32)
        else:
            cols = np.full((pts.shape[0], 3), 0.72, dtype=np.float32)
    elif ext == ".xyz":
        rows: list[list[float]] = []
        with file_path.open("r", encoding="utf-8", errors="strict") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line or line.startswith("#") or line.startswith("//"):
                    continue
                parts = line.replace(",", " ").split()
                if len(parts) < 3:
                    raise ValueError("XYZ row must have at least X Y Z columns")
                vals = [float(v) for v in parts[:6]]
                rows.append(vals)
        if not rows:
            raise ValueError("XYZ point cloud contains zero points")
        col_count = len(rows[0])
        if any(len(r) != col_count for r in rows):
            raise ValueError("Inconsistent column counts in XYZ point cloud")
        arr = np.asarray(rows, dtype=np.float32)
        if not np.all(np.isfinite(arr)):
            raise ValueError("XYZ point cloud contains non-finite coordinates")
        pts = arr[:, :3]
        if col_count >= 6:
            rgb = arr[:, 3:6]
            scale = 255.0 if float(rgb.max()) > 1.0 else 1.0
            cols = np.clip(rgb / scale, 0.0, 1.0).astype(np.float32)
        else:
            cols = np.full((pts.shape[0], 3), 0.72, dtype=np.float32)
    elif ext in {".las", ".laz"}:
        las = laspy.read(str(file_path))
        # LAS uses Z-up -> convert to Three.js Y-up (x, z, -y)
        x = np.asarray(las.x, dtype=np.float32)
        y_las = np.asarray(las.y, dtype=np.float32)
        z_las = np.asarray(las.z, dtype=np.float32)
        pts = np.column_stack([x, z_las, -y_las]).astype(np.float32)
        if pts.shape[0] == 0:
            raise ValueError("LAS file contains zero points")
        if hasattr(las, "red") and hasattr(las, "green") and hasattr(las, "blue"):
            scale = 65535.0 if np.max(las.red) > 255 else 255.0
            cols = np.column_stack(
                [
                    np.asarray(las.red, dtype=np.float32) / scale,
                    np.asarray(las.green, dtype=np.float32) / scale,
                    np.asarray(las.blue, dtype=np.float32) / scale,
                ]
            ).astype(np.float32)
        else:
            cols = np.full((pts.shape[0], 3), 0.65, dtype=np.float32)
    else:
        raise ValueError(f"Unsupported scan format: {ext}")

    pmin = pts.min(axis=0)
    pmax = pts.max(axis=0)
    bounds = {
        "min_x": round(float(pmin[0]), 4),
        "min_y": round(float(pmin[1]), 4),
        "min_z": round(float(pmin[2]), 4),
        "max_x": round(float(pmax[0]), 4),
        "max_y": round(float(pmax[1]), 4),
        "max_z": round(float(pmax[2]), 4),
    }

    # Estimate global baseline scan roughness via small sample KNN plane fit residual
    sample_n = min(len(pts), 4000)
    idx = np.linspace(0, len(pts) - 1, sample_n, dtype=int)
    sub = o3d.geometry.PointCloud()
    sub.points = o3d.utility.Vector3dVector(pts[idx].astype(np.float64))
    sub.estimate_covariances(search_param=o3d.geometry.KDTreeSearchParamKNN(knn=12))
    covs = np.asarray(sub.covariances)
    if len(covs) > 0:
        eigvals = np.linalg.eigvalsh(covs)
        min_eig = np.maximum(eigvals[:, 0], 0.0)
        noise_mm = float(np.median(np.sqrt(min_eig)) * 1000.0)
    else:
        noise_mm = 0.0

    return LoadedScan(points=pts, colors=cols, bounds=bounds, noise_sigma_mm=round(noise_mm, 3))


def build_spatial_octree(
    pts: np.ndarray,
    cols: np.ndarray,
    octree_dir: Path,
    max_leaf_points: int = 300000,
) -> dict[str, Any]:
    """
    Build a multi-LOD spatial octree on disk so the frontend can stream LOD0 immediately
    and refine regional chunks up to 2M+ points.
    """
    octree_dir.mkdir(parents=True, exist_ok=True)
    n = len(pts)

    # Save LOD0 subsample (up to 160,000 points) for fast initial display
    lod0_cap = min(n, 160000)
    lod0_idx = np.linspace(0, n - 1, lod0_cap, dtype=int) if n > lod0_cap else np.arange(n)
    np.save(octree_dir / "lod0_xyz.npy", pts[lod0_idx].astype(np.float32))
    np.save(octree_dir / "lod0_rgb.npy", cols[lod0_idx].astype(np.float32))

    # Build octant chunks (8 spatial buckets) for progressive streaming
    center = (pts.min(axis=0) + pts.max(axis=0)) * 0.5
    oct_bits = (
        ((pts[:, 0] >= center[0]).astype(np.int32) << 0)
        | ((pts[:, 1] >= center[1]).astype(np.int32) << 1)
        | ((pts[:, 2] >= center[2]).astype(np.int32) << 2)
    )
    chunks: list[dict[str, Any]] = []
    for oct_id in range(8):
        mask = oct_bits == oct_id
        count = int(mask.sum())
        if count == 0:
            continue
        sub_pts = pts[mask]
        sub_cols = cols[mask]
        if count > max_leaf_points:
            step_idx = np.linspace(0, count - 1, max_leaf_points, dtype=int)
            sub_pts = sub_pts[step_idx]
            sub_cols = sub_cols[step_idx]
        np.save(octree_dir / f"oct_{oct_id}_xyz.npy", sub_pts.astype(np.float32))
        np.save(octree_dir / f"oct_{oct_id}_rgb.npy", sub_cols.astype(np.float32))
        chunks.append({"octant": oct_id, "point_count": int(len(sub_pts))})

    manifest = {
        "total_points": int(n),
        "lod0_points": int(len(lod0_idx)),
        "chunks": chunks,
    }
    (octree_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return manifest


def read_octree_points(octree_dir: Path, max_points: int = 150000) -> tuple[np.ndarray, np.ndarray]:
    lod0_xyz = octree_dir / "lod0_xyz.npy"
    lod0_rgb = octree_dir / "lod0_rgb.npy"
    if lod0_xyz.is_file() and lod0_rgb.is_file():
        pts = np.load(lod0_xyz)
        cols = np.load(lod0_rgb)
        if len(pts) > max_points:
            idx = np.linspace(0, len(pts) - 1, max_points, dtype=int)
            pts = pts[idx]
            cols = cols[idx]
        return pts, cols
    raise FileNotFoundError("Octree LOD0 data not found")


def read_octree_manifest(octree_dir: Path) -> dict[str, Any]:
    mf = octree_dir / "manifest.json"
    if not mf.is_file():
        raise FileNotFoundError("Octree manifest not found")
    return dict(json.loads(mf.read_text(encoding="utf-8")))


def read_octree_chunk(octree_dir: Path, octant: int) -> tuple[np.ndarray, np.ndarray]:
    if octant < 0 or octant > 7:
        raise ValueError("Octant must be in 0..7")
    xyz_path = octree_dir / f"oct_{octant}_xyz.npy"
    rgb_path = octree_dir / f"oct_{octant}_rgb.npy"
    if not xyz_path.is_file() or not rgb_path.is_file():
        return np.empty((0, 3), dtype=np.float32), np.empty((0, 3), dtype=np.float32)
    return np.load(xyz_path).astype(np.float32), np.load(rgb_path).astype(np.float32)
