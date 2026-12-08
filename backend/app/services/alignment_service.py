from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

import numpy as np
import open3d as o3d
from scipy.spatial import cKDTree

from app.models.entities import Element, Setting


@dataclass
class AlignmentOutcome:
    fitness: float
    inlier_rmse_m: float
    transform_matrix: list[list[float]]
    duration_ms: int


@dataclass
class ElementDeviationOutcome:
    element_id: str
    signed_offset_mm: float | None
    abs_offset_mm: float | None
    scanned_x: float | None
    scanned_y: float | None
    scanned_z: float | None
    scan_noise_mm: float | None
    coverage_ratio: float
    point_count_near: int
    status: str


def _sample_element_surface(el: Element, spacing_m: float = 0.16, max_grid: int = 24) -> tuple[np.ndarray, np.ndarray]:
    """Sample planned surface points + outward unit normals uniformly by element face dimensions."""
    cx, cy, cz = el.planned_x, el.planned_y, el.planned_z
    hx, hy, hz = max(0.025, el.dim_x * 0.5), max(0.025, el.dim_y * 0.5), max(0.025, el.dim_z * 0.5)

    nx = max(3, min(max_grid, int(round(el.dim_x / spacing_m)) + 1))
    ny = max(3, min(max_grid, int(round(el.dim_y / spacing_m)) + 1))
    nz = max(3, min(max_grid, int(round(el.dim_z / spacing_m)) + 1))

    gx = np.linspace(-0.92, 0.92, nx)
    gy = np.linspace(-0.92, 0.92, ny)
    gz = np.linspace(-0.92, 0.92, nz)

    pts: list[np.ndarray] = []
    nrms: list[np.ndarray] = []

    def add_face(u_arr: np.ndarray, v_arr: np.ndarray, builder: Any, normal: list[float]) -> None:
        uu, vv = np.meshgrid(u_arr, v_arr, indexing="ij")
        uf = uu.ravel()
        vf = vv.ravel()
        face_pts = builder(uf, vf)
        pts.append(face_pts)
        nrms.append(np.tile(np.array(normal, dtype=np.float64), (len(uf), 1)))

    add_face(
        gy, gz, lambda u, v: np.column_stack([np.full_like(u, cx + hx), cy + u * hy, cz + v * hz]), [1.0, 0.0, 0.0]
    )
    add_face(
        gy, gz, lambda u, v: np.column_stack([np.full_like(u, cx - hx), cy + u * hy, cz + v * hz]), [-1.0, 0.0, 0.0]
    )
    add_face(
        gx, gz, lambda u, v: np.column_stack([cx + u * hx, np.full_like(u, cy + hy), cz + v * hz]), [0.0, 1.0, 0.0]
    )
    add_face(
        gx, gz, lambda u, v: np.column_stack([cx + u * hx, np.full_like(u, cy - hy), cz + v * hz]), [0.0, -1.0, 0.0]
    )
    add_face(
        gx, gy, lambda u, v: np.column_stack([cx + u * hx, cy + v * hy, np.full_like(u, cz + hz)]), [0.0, 0.0, 1.0]
    )
    add_face(
        gx, gy, lambda u, v: np.column_stack([cx + u * hx, cy + v * hy, np.full_like(u, cz - hz)]), [0.0, 0.0, -1.0]
    )

    return np.vstack(pts), np.vstack(nrms)


def build_bim_reference_cloud(elements: list[Element]) -> o3d.geometry.PointCloud:
    pts_all: list[np.ndarray] = []
    nrm_all: list[np.ndarray] = []
    for el in elements:
        p, n = _sample_element_surface(el, spacing_m=0.14, max_grid=64)
        pts_all.append(p)
        nrm_all.append(n)

    if not pts_all:
        raise ValueError("No BIM elements available to build reference point cloud")

    pcd = o3d.geometry.PointCloud()
    pcd.points = o3d.utility.Vector3dVector(np.vstack(pts_all))
    pcd.normals = o3d.utility.Vector3dVector(np.vstack(nrm_all))
    return pcd


def run_fpfh_ransac_icp(
    scan_pts: np.ndarray,
    elements: list[Element],
    progress_cb: Any = None,
) -> AlignmentOutcome:
    """
    Voxel downsample -> Estimate normals -> FPFH + RANSAC global registration ->
    Multi-scale Point-to-Plane ICP refinement.
    """
    t0 = time.perf_counter()
    if progress_cb:
        progress_cb("sampling_bim", 15)

    target_full = build_bim_reference_cloud(elements)
    source_full = o3d.geometry.PointCloud()
    source_full.points = o3d.utility.Vector3dVector(scan_pts.astype(np.float64))

    voxel_size = 0.25
    if progress_cb:
        progress_cb("voxel_and_fpfh", 35)

    src_down = source_full.voxel_down_sample(voxel_size)
    tgt_down = target_full.voxel_down_sample(voxel_size)

    src_down.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=voxel_size * 2.5, max_nn=30))
    tgt_down.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=voxel_size * 2.5, max_nn=30))
    source_full.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=0.35, max_nn=30))

    fpfh_radius = voxel_size * 5.0
    src_fpfh = o3d.pipelines.registration.compute_fpfh_feature(
        src_down,
        o3d.geometry.KDTreeSearchParamHybrid(radius=fpfh_radius, max_nn=100),
        range(len(src_down.points)),
    )
    tgt_fpfh = o3d.pipelines.registration.compute_fpfh_feature(
        tgt_down,
        o3d.geometry.KDTreeSearchParamHybrid(radius=fpfh_radius, max_nn=100),
        range(len(tgt_down.points)),
    )

    if progress_cb:
        progress_cb("ransac_global", 60)

    o3d.utility.random.seed(42)
    ransac_dist = voxel_size * 2.5
    ransac_res = o3d.pipelines.registration.registration_ransac_based_on_feature_matching(
        src_down,
        tgt_down,
        src_fpfh,
        tgt_fpfh,
        mutual_filter=False,
        max_correspondence_distance=ransac_dist,
        estimation_method=o3d.pipelines.registration.TransformationEstimationPointToPoint(False),
        ransac_n=3,
        checkers=[
            o3d.pipelines.registration.CorrespondenceCheckerBasedOnEdgeLength(0.9),
            o3d.pipelines.registration.CorrespondenceCheckerBasedOnDistance(ransac_dist),
        ],
        criteria=o3d.pipelines.registration.RANSACConvergenceCriteria(100000, 0.999),
    )

    if progress_cb:
        progress_cb("point_to_plane_icp", 85)

    candidates: list[np.ndarray] = []
    if float(ransac_res.transformation[1, 1]) > 0.85:
        candidates.append(ransac_res.transformation)

    # Always evaluate upright bounding-box-centered yaw seeds unless RANSAC already achieved high-confidence fit
    if not candidates or float(ransac_res.fitness) < 0.90:
        s_pts = np.asarray(source_full.points)
        t_pts = np.asarray(target_full.points)
        src_c = (s_pts.min(axis=0) + s_pts.max(axis=0)) * 0.5
        tgt_c = (t_pts.min(axis=0) + t_pts.max(axis=0)) * 0.5
        for deg in (0.0, 90.0, 180.0, 270.0):
            rad = np.deg2rad(deg)
            rot = np.array(
                [
                    [np.cos(rad), 0.0, np.sin(rad)],
                    [0.0, 1.0, 0.0],
                    [-np.sin(rad), 0.0, np.cos(rad)],
                ],
                dtype=np.float64,
            )
            seed_t = np.eye(4, dtype=np.float64)
            seed_t[:3, :3] = rot
            seed_t[:3, 3] = tgt_c - rot @ src_c
            candidates.append(seed_t)

    best_coarse: o3d.pipelines.registration.RegistrationResult | None = None
    for init_t in candidates:
        icp_coarse = o3d.pipelines.registration.registration_icp(
            source_full,
            target_full,
            max_correspondence_distance=1.2,
            init=init_t,
            estimation_method=o3d.pipelines.registration.TransformationEstimationPointToPlane(),
            criteria=o3d.pipelines.registration.ICPConvergenceCriteria(max_iteration=40),
        )
        if best_coarse is None or (icp_coarse.fitness, -icp_coarse.inlier_rmse) > (
            best_coarse.fitness,
            -best_coarse.inlier_rmse,
        ):
            best_coarse = icp_coarse

    assert best_coarse is not None
    icp_mid = o3d.pipelines.registration.registration_icp(
        source_full,
        target_full,
        max_correspondence_distance=0.35,
        init=best_coarse.transformation,
        estimation_method=o3d.pipelines.registration.TransformationEstimationPointToPlane(),
        criteria=o3d.pipelines.registration.ICPConvergenceCriteria(max_iteration=45),
    )
    icp_fine = o3d.pipelines.registration.registration_icp(
        source_full,
        target_full,
        max_correspondence_distance=0.12,
        init=icp_mid.transformation,
        estimation_method=o3d.pipelines.registration.TransformationEstimationPointToPlane(),
        criteria=o3d.pipelines.registration.ICPConvergenceCriteria(max_iteration=80),
    )

    duration_ms = int((time.perf_counter() - t0) * 1000)
    if progress_cb:
        progress_cb("done", 100)

    return AlignmentOutcome(
        fitness=round(float(icp_fine.fitness), 5),
        inlier_rmse_m=round(float(icp_fine.inlier_rmse), 6),
        transform_matrix=[[float(v) for v in row] for row in icp_fine.transformation],
        duration_ms=duration_ms,
    )


def run_manual_3pt_alignment(
    scan_pts: np.ndarray,
    elements: list[Element],
    bim_points: list[list[float]],
    scan_points_picked: list[list[float]],
    refine_icp: bool = True,
) -> AlignmentOutcome:
    """Compute rigid transform via Kabsch SVD from 3 corresponding point pairs, optionally refining with ICP."""
    t0 = time.perf_counter()
    if len(bim_points) != 3 or len(scan_points_picked) != 3:
        raise ValueError("Manual alignment requires exactly 3 BIM points and 3 Scan points")

    src = np.asarray(scan_points_picked, dtype=np.float64)
    dst = np.asarray(bim_points, dtype=np.float64)
    src_centroid = src.mean(axis=0)
    dst_centroid = dst.mean(axis=0)

    h_mat = (src - src_centroid).T @ (dst - dst_centroid)
    u, _s, vt = np.linalg.svd(h_mat)
    rot = vt.T @ u.T
    if np.linalg.det(rot) < 0:
        vt[-1, :] *= -1
        rot = vt.T @ u.T
    trans = dst_centroid - rot @ src_centroid

    init_mat = np.eye(4, dtype=np.float64)
    init_mat[:3, :3] = rot
    init_mat[:3, 3] = trans

    target_full = build_bim_reference_cloud(elements)
    source_full = o3d.geometry.PointCloud()
    source_full.points = o3d.utility.Vector3dVector(scan_pts.astype(np.float64))

    if refine_icp:
        reg = o3d.pipelines.registration.registration_icp(
            source_full,
            target_full,
            max_correspondence_distance=0.18,
            init=init_mat,
            estimation_method=o3d.pipelines.registration.TransformationEstimationPointToPlane(),
            criteria=o3d.pipelines.registration.ICPConvergenceCriteria(max_iteration=50),
        )
        final_mat = reg.transformation
        fitness = float(reg.fitness)
        rmse = float(reg.inlier_rmse)
    else:
        ev = o3d.pipelines.registration.evaluate_registration(source_full, target_full, 0.18, init_mat)
        final_mat = init_mat
        fitness = float(ev.fitness)
        rmse = float(ev.inlier_rmse)

    duration_ms = int((time.perf_counter() - t0) * 1000)
    return AlignmentOutcome(
        fitness=round(fitness, 5),
        inlier_rmse_m=round(rmse, 6),
        transform_matrix=[[float(v) for v in row] for row in final_mat],
        duration_ms=duration_ms,
    )


def compute_element_deviations(
    scan_pts: np.ndarray,
    transform_matrix: list[list[float]],
    elements: list[Element],
    settings_row: Setting,
) -> list[ElementDeviationOutcome]:
    """Compute per-element displacement, coverage, and local scan noise against the aligned scan."""
    if not elements:
        return []
    if len(scan_pts) == 0:
        return [
            ElementDeviationOutcome(
                element_id=el.id,
                signed_offset_mm=None,
                abs_offset_mm=None,
                scanned_x=None,
                scanned_y=None,
                scanned_z=None,
                scan_noise_mm=None,
                coverage_ratio=0.0,
                point_count_near=0,
                status="uncertain",
            )
            for el in elements
        ]
    mat = np.asarray(transform_matrix, dtype=np.float64)
    pts_h = np.hstack([scan_pts.astype(np.float64), np.ones((len(scan_pts), 1), dtype=np.float64)])
    aligned_pts = (pts_h @ mat.T)[:, :3]

    tree = cKDTree(aligned_pts)
    match_mm = float(settings_row.match_threshold_mm)
    minor_mm = float(settings_row.minor_threshold_mm)
    min_cov = float(settings_row.min_coverage_ratio)
    max_noise_mm = float(settings_row.max_noise_mm)

    outcomes: list[ElementDeviationOutcome] = []

    for el in elements:
        surf_pts, surf_nrms = _sample_element_surface(el, spacing_m=0.16, max_grid=16)
        dists, indices = tree.query(surf_pts, k=1)

        band_mask = dists <= 0.10
        coverage_ratio = float(np.mean(band_mask))

        # Interior-trimmed bounding query avoids grabbing adjoining Slabs/Beams/Columns
        margin_x = -0.90 if el.category == "Beams" else 0.14
        margin_y_bot = -0.55 if el.category == "Columns" else (-0.14 if el.category == "MEP Sleeves" else 0.14)
        margin_y_top = -0.55 if el.category == "Columns" else (0.015 if el.category == "Beams" else 0.14)
        margin_z = 0.14
        hx = max(0.08, el.dim_x * 0.5 + margin_x)
        hy_bot = max(0.08, el.dim_y * 0.5 + margin_y_bot)
        hy_top = max(0.08, el.dim_y * 0.5 + margin_y_top)
        hz = max(0.08, el.dim_z * 0.5 + margin_z)
        near_mask = (
            (np.abs(aligned_pts[:, 0] - el.planned_x) <= hx)
            & (aligned_pts[:, 1] >= el.planned_y - hy_bot)
            & (aligned_pts[:, 1] <= el.planned_y + hy_top)
            & (np.abs(aligned_pts[:, 2] - el.planned_z) <= hz)
        )
        near_pts = aligned_pts[near_mask]
        point_count_near = int(len(near_pts))

        ctx_mask = (
            (np.abs(aligned_pts[:, 0] - el.planned_x) <= el.dim_x * 0.5 + 1.8)
            & (np.abs(aligned_pts[:, 1] - el.planned_y) <= el.dim_y * 0.5 + 1.8)
            & (np.abs(aligned_pts[:, 2] - el.planned_z) <= el.dim_z * 0.5 + 1.8)
        )
        context_points = int(np.sum(ctx_mask))

        if point_count_near < 15 or coverage_ratio < min_cov:
            noise_mm = round(float(np.std(dists) * 1000.0), 2) if point_count_near >= 3 else None
            if context_points >= 120 and point_count_near <= 12 and coverage_ratio < 0.08:
                status = "missing"
            else:
                status = "uncertain"

            outcomes.append(
                ElementDeviationOutcome(
                    element_id=el.id,
                    signed_offset_mm=None,
                    abs_offset_mm=None,
                    scanned_x=None,
                    scanned_y=None,
                    scanned_z=None,
                    scan_noise_mm=noise_mm,
                    coverage_ratio=round(coverage_ratio, 4),
                    point_count_near=point_count_near,
                    status=status,
                )
            )
            continue

        # Robust signed/unsigned displacement and post-shift surface residual noise
        matched_scan = aligned_pts[indices[band_mask]]
        matched_surf = surf_pts[band_mask]
        matched_nrms = surf_nrms[band_mask]
        deltas = matched_scan - matched_surf
        signed_proj_m = np.sum(deltas * matched_nrms, axis=1)

        scan_min = near_pts.min(axis=0)
        scan_max = near_pts.max(axis=0)
        scan_center = (scan_min + scan_max) * 0.5
        centroid_shift_vec = scan_center - np.array([el.planned_x, el.planned_y, el.planned_z])

        if el.category in {"Columns", "Beams"}:
            # For Columns use XY lateral center; for Beams use Y/Z cross-section center
            if el.category == "Columns":
                shift_vec = np.array([centroid_shift_vec[0], 0.0, centroid_shift_vec[2]])
                scan_center = np.array([scan_center[0], el.planned_y, scan_center[2]])
            else:
                shift_vec = np.array([0.0, centroid_shift_vec[1], centroid_shift_vec[2]])
                scan_center = np.array([el.planned_x, scan_center[1], scan_center[2]])
            shift_mm = float(np.linalg.norm(shift_vec) * 1000.0)
            dom_idx = int(np.argmax(np.abs(shift_vec)))
            signed_mm = float(shift_vec[dom_idx] * 1000.0)
            # True surface noise = orthogonal residual after removing the element's rigid shift
            post_shift_proj = np.sum((matched_scan - (matched_surf + shift_vec)) * matched_nrms, axis=1)
            noise_mm = round(float(np.median(np.abs(post_shift_proj - np.median(post_shift_proj))) * 1482.6), 2)
        else:
            signed_mm = float(np.median(signed_proj_m) * 1000.0)
            shift_mm = float(abs(signed_mm))
            noise_mm = round(float(np.median(np.abs(signed_proj_m - np.median(signed_proj_m))) * 1482.6), 2)

        if noise_mm > max_noise_mm:
            status = "uncertain"
        elif shift_mm <= match_mm:
            status = "match"
        elif shift_mm <= minor_mm:
            status = "minor"
        else:
            status = "critical"

        outcomes.append(
            ElementDeviationOutcome(
                element_id=el.id,
                signed_offset_mm=round(signed_mm, 2),
                abs_offset_mm=round(shift_mm, 2),
                scanned_x=round(float(scan_center[0]), 4),
                scanned_y=round(float(scan_center[1]), 4),
                scanned_z=round(float(scan_center[2]), 4),
                scan_noise_mm=noise_mm,
                coverage_ratio=round(coverage_ratio, 4),
                point_count_near=point_count_near,
                status=status,
            )
        )

    return outcomes
