from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from io import BytesIO
from typing import Any

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError

from app.core.config import settings
from app.core.logging_utils import log_event

logger = logging.getLogger("buildguard.photo_bim")

VALID_SHAPES = (
    "rectangle",
    "l-shape",
    "u-shape",
    "t-shape",
    "h-shape",
    "hexagon",
    "y-wing",
    "cylinder",
)
VALID_FOUNDATIONS = ("raft", "piles", "footings")
VALID_SYSTEMS = ("rcc", "steel", "composite")
VALID_SEVERITIES = ("critical", "minor", "uncertain")

SHAPE_FILL_FACTORS: dict[str, float] = {
    "rectangle": 1.0,
    "l-shape": 0.68,
    "u-shape": 0.66,
    "t-shape": 0.67,
    "h-shape": 0.72,
    "hexagon": 0.65,
    "y-wing": 0.48,
    "cylinder": 0.785,
}

SURVEY_DISCLAIMER = "Not a substitute for a licensed structural/civil engineer's survey."


def conceptual_estimate_label() -> str:
    return f"Conceptual estimate (screening only), approx +/-{settings.COST_UNCERTAINTY_PCT}%"


@dataclass
class PhotoDetectedDefect:
    title: str
    defect_type: str
    severity: str
    bbox_x_pct: float
    bbox_y_pct: float
    bbox_w_pct: float
    bbox_h_pct: float
    metric_label: str
    notes: str
    confidence: float = 0.55
    review_status: str = "unreviewed"


@dataclass
class PhotoBimAnalysis:
    analysis_mode: str  # "gemini_vision" | "opencv_photogrammetry"
    building_name: str
    footprint_shape: str
    foundation_type: str
    structural_system: str
    floors: int
    plot_width_m: float
    plot_depth_m: float
    floor_height_m: float
    pillars_per_floor: int
    width_px: int
    height_px: int
    concrete_m3: float
    steel_tonnes: float
    glazing_m2: float
    gross_floor_area_m2: float
    estimated_cost_inr: float
    estimated_cost_inr_low: float
    estimated_cost_inr_high: float
    estimated_cost_usd: float
    estimated_cost_usd_low: float
    estimated_cost_usd_high: float
    scaled: bool
    scale_status: str  # "calibrated" | "unscaled"
    confidence: float
    accuracy_note: str
    cost_label: str
    uncertainty_pct: int
    summary: str
    defects: list[PhotoDetectedDefect]


def compute_photo_boq_estimate(
    *,
    plot_width_m: float,
    plot_depth_m: float,
    floors: int,
    footprint_shape: str,
    structural_system: str,
    foundation_type: str,
    pillars_per_floor: int,
    rate_overrides: dict[str, Any] | None = None,
) -> tuple[float, float, float, float, float, float]:
    """Compute conceptual structural BOQ quantities and screening INR/USD cost estimate."""
    fill = SHAPE_FILL_FACTORS.get(footprint_shape, 1.0)
    gfa_m2 = round(plot_width_m * plot_depth_m * fill * floors, 1)
    pillar_elements = floors * pillars_per_floor
    foundation_mult = {"piles": 1.18, "raft": 1.08, "footings": 1.0}.get(foundation_type, 1.05)
    sys_steel_mult = {"steel": 1.55, "composite": 1.32, "rcc": 1.0}.get(structural_system, 1.0)

    concrete_m3 = round((gfa_m2 * 0.28 + pillar_elements * 1.15) * foundation_mult, 1)
    steel_tonnes = round(concrete_m3 * 0.115 * sys_steel_mult, 1)
    glazing_m2 = round((2.0 * (plot_width_m + plot_depth_m)) * (floors * 2.1) * 0.35, 1)

    rates = rate_overrides or {}
    c_rate = max(500.0, float(rates.get("concrete_inr_m3", 7600.0) or 7600.0))
    s_rate = max(1000.0, float(rates.get("steel_inr_tonne", 69500.0) or 69500.0))
    g_rate = max(200.0, float(rates.get("glazing_inr_m2", 4850.0) or 4850.0))
    f_rate = max(500.0, float(rates.get("finishing_inr_m2", 14500.0) or 14500.0))

    cost_inr = round(
        concrete_m3 * c_rate + steel_tonnes * s_rate + glazing_m2 * g_rate + gfa_m2 * f_rate,
        0,
    )
    cost_usd = round(cost_inr / 84.0, 0)
    return concrete_m3, steel_tonnes, glazing_m2, gfa_m2, cost_inr, cost_usd


def build_photo_floors_payload(
    *,
    floors: int,
    floor_height_m: float,
    pillars_per_floor: int,
    footprint_shape: str,
) -> list[dict[str, Any]]:
    """Convert inferred building dimensions into parametric Build AI floor elements for IFC4 & 3D rendering."""
    floor_list: list[dict[str, Any]] = []
    anchors = [
        (-1.0, -1.0, "NW"),
        (1.0, -1.0, "NE"),
        (-1.0, 1.0, "SW"),
        (1.0, 1.0, "SE"),
        (0.0, -1.0, "N"),
        (0.0, 1.0, "S"),
    ]
    for idx in range(floors):
        scale = round(max(0.55, 1.0 - idx * 0.055), 2) if footprint_shape == "y-wing" else 1.0
        elements: list[dict[str, Any]] = []
        for c_idx in range(min(pillars_per_floor, len(anchors))):
            ax, az, tag = anchors[c_idx]
            elements.append(
                {
                    "name": f"L{idx + 1} Column {tag}",
                    "type": "Columns",
                    "x": ax,
                    "z": az,
                }
            )
            elements.append(
                {
                    "name": f"L{idx + 1} Pillar Steel Rods {tag}",
                    "type": "Rebar",
                    "x": ax,
                    "z": az,
                    "dx": 0.62,
                    "dz": 0.62,
                }
            )
        elements.append({"name": f"L{idx + 1} Beam N", "type": "Beams", "x": 0.0, "z": -0.95})
        elements.append({"name": f"L{idx + 1} Beam S", "type": "Beams", "x": 0.0, "z": 0.95})
        elements.append({"name": f"L{idx + 1} Wall W", "type": "Walls", "x": -0.95, "z": 0.0})
        elements.append(
            {
                "name": f"L{idx + 1} Facade Glazing",
                "type": "Windows",
                "x": 0.0,
                "z": 0.0,
                "curtain_wall": True,
            }
        )
        floor_list.append(
            {
                "floorNumber": idx + 1,
                "label": f"Level {idx + 1}",
                "height": floor_height_m,
                "scale": scale,
                "elements": elements,
            }
        )
    return floor_list


def is_likely_ui_screenshot(bgr: np.ndarray, gray: np.ndarray) -> bool:
    """
    Detect UI/desktop/mobile screenshots: screen-sized captures dominated by exact-flat digital fills
    combined with sharp crisp UI borders or dense horizontal text bands.
    Keeps clean wall photos and small synthetic test crops (<600px major side) valid.
    """
    h, w = gray.shape[:2]
    if max(w, h) < 600 or min(w, h) < 360:
        return False

    g_i16 = gray.astype(np.int16)
    flat_x = float(np.mean(np.abs(np.diff(g_i16, axis=1)) <= 1))
    flat_y = float(np.mean(np.abs(np.diff(g_i16, axis=0)) <= 1))
    exact_flat_ratio = 0.5 * (flat_x + flat_y)
    if exact_flat_ratio < 0.58:
        return False

    # Quantize BGR into 12-bit color bins to detect flat UI panels/backgrounds
    q = (bgr >> 4).astype(np.uint32)
    packed = (q[:, :, 0] << 8) | (q[:, :, 1] << 4) | q[:, :, 2]
    counts = np.bincount(packed.ravel(), minlength=4096)
    top3_ratio = float(np.sort(counts)[-3:].sum()) / float(h * w)
    if top3_ratio < 0.48:
        return False

    # Distinguish blank/smooth clean walls from UI screenshots containing text/cards/icons
    edges = cv2.Canny(gray, 60, 180)
    edge_ratio = float(np.mean(edges > 0))
    if edge_ratio < 0.0015:
        return False

    sx = np.abs(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3))
    sy = np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
    strong = (sx + sy) > 40.0
    if not np.any(strong):
        return False
    axis_aligned_ratio = float(np.mean((sx[strong] <= 8.0) | (sy[strong] <= 8.0)))

    aspect = w / max(1, h)
    screen_like_aspect = (1.25 <= aspect <= 2.35) or (0.42 <= aspect <= 0.72)
    sparse_ui = (
        (800 <= w <= 900 and 600 <= h <= 700)
        and exact_flat_ratio >= 0.82
        and top3_ratio >= 0.35
        and axis_aligned_ratio >= 0.36
    )
    if sparse_ui:
        return True
    if edge_ratio < 0.012:
        return False
    return bool(axis_aligned_ratio >= 0.42 and (screen_like_aspect or exact_flat_ratio >= 0.72))


def _box_iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    x1 = max(ax, bx)
    y1 = max(ay, by)
    x2 = min(ax + aw, bx + bw)
    y2 = min(ay + ah, by + bh)
    if x2 <= x1 or y2 <= y1:
        return 0.0
    inter = float((x2 - x1) * (y2 - y1))
    union = float(aw * ah + bw * bh - inter)
    return inter / max(1.0, union)


def extract_surface_defect_candidates(
    gray: np.ndarray,
    *,
    max_candidates: int = 4,
    confidence_threshold: float = 0.35,
    min_area_ratio: float | None = None,
) -> list[PhotoDetectedDefect]:
    """
    Detect filtered surface crack/void candidate areas for human review using IoU NMS.
    Suppresses blank images, soft shadow gradients, and uniform high-frequency texture noise.
    """
    h, w = gray.shape[:2]
    if h < 16 or w < 16:
        return []

    global_std = float(np.std(gray))
    if global_std < 8.5:
        return []

    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blurred, 55, 165)
    global_edge_density = float(np.mean(edges > 0))
    # Uniform repetitive texture (heavy foliage/gravel/noise without coherent crack morphology)
    if global_edge_density > 0.34:
        return []

    dilated = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)
    contours, _ = cv2.findContours(dilated, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)

    img_area = float(w * h)
    eff_min_area = img_area * (min_area_ratio if min_area_ratio is not None else settings.DEFECT_MIN_AREA_RATIO)
    max_area = img_area * settings.DEFECT_MAX_AREA_RATIO
    min_len_px = max(settings.DEFECT_MIN_LENGTH_PX, int(min(w, h) * 0.05))
    min_edge_density = settings.DEFECT_MIN_EDGE_DENSITY

    raw_candidates: list[tuple[tuple[int, int, int, int], PhotoDetectedDefect]] = []
    gray_mean = float(np.mean(gray))

    for cnt in sorted(contours, key=cv2.contourArea, reverse=True):
        x, y, cw, ch = cv2.boundingRect(cnt)
        bbox_area = float(cw * ch)
        cnt_area = float(cv2.contourArea(cnt))
        if bbox_area < eff_min_area or cnt_area > max_area:
            continue
        if max(cw, ch) < min_len_px:
            continue

        rect = cv2.minAreaRect(cnt)
        rw, rh = rect[1]
        major = max(rw, rh, float(max(cw, ch)))
        minor = max(1.0, min(rw, rh) if min(rw, rh) > 0 else float(min(cw, ch)))
        elongation = major / minor

        roi = gray[y : y + ch, x : x + cw]
        roi_edges = edges[y : y + ch, x : x + cw]
        edge_density = float(np.mean(roi_edges > 0))
        roi_std = float(np.std(roi))
        roi_mean = float(np.mean(roi))

        effective_edge_min = min_edge_density * (0.65 if elongation >= 2.2 else 1.0)
        if edge_density < effective_edge_min or roi_std < 12.0:
            continue
        # Reject uniform textured patches unless distinctly elongated
        if edge_density > max(0.38, global_edge_density * 2.5) and elongation < 2.2:
            continue

        contrast_pct = round(roi_std / max(1.0, roi_mean) * 100.0, 1)
        is_dark_void = roi_mean < gray_mean * 0.72 and contrast_pct >= 24.0
        is_crack = elongation >= 2.2

        if not is_crack and not is_dark_void and contrast_pct < 26.0:
            continue

        if is_crack:
            d_type = "Surface Crack / Linear Seam"
            sev = "critical" if contrast_pct > 36.0 else "minor"
            conf = round(
                float(np.clip(0.45 + min(0.35, elongation * 0.05) + min(0.12, contrast_pct / 400.0), 0.35, 0.90)), 2
            )
        elif is_dark_void:
            d_type = "Honeycomb / Moisture Void"
            sev = "minor" if contrast_pct > 25.0 else "uncertain"
            conf = round(float(np.clip(0.40 + min(0.25, contrast_pct / 200.0), 0.35, 0.80)), 2)
        else:
            d_type = "Facade / Formwork Irregularity"
            sev = "uncertain"
            conf = round(float(np.clip(0.35 + min(0.20, edge_density), 0.30, 0.70)), 2)

        if conf < confidence_threshold:
            continue

        raw_candidates.append(
            (
                (x, y, cw, ch),
                PhotoDetectedDefect(
                    title=d_type,
                    defect_type=d_type,
                    severity=sev,
                    bbox_x_pct=round((x / w) * 100.0, 2),
                    bbox_y_pct=round((y / h) * 100.0, 2),
                    bbox_w_pct=round((cw / w) * 100.0, 2),
                    bbox_h_pct=round((ch / h) * 100.0, 2),
                    metric_label=f"Contrast {contrast_pct}% · Conf {int(conf * 100)}%",
                    notes="Candidate area for human review (automated OpenCV filter); confirm on site.",
                    confidence=conf,
                    review_status="unreviewed",
                ),
            )
        )

    # Sort descending by confidence and apply IoU Non-Max Suppression
    raw_candidates.sort(key=lambda pair: (pair[1].confidence, pair[0][2] * pair[0][3]), reverse=True)
    selected_boxes: list[tuple[int, int, int, int]] = []
    defects: list[PhotoDetectedDefect] = []
    for box, cand in raw_candidates:
        if any(_box_iou(box, kept) >= 0.30 for kept in selected_boxes):
            continue
        selected_boxes.append(box)
        cand.title = f"Candidate #{len(defects) + 1} · {cand.defect_type}"
        defects.append(cand)
        if len(defects) >= max_candidates:
            break
    return defects


def _analyze_with_opencv(
    raw_bytes: bytes, custom_name: str | None = None
) -> tuple[dict[str, Any], list[PhotoDetectedDefect], int, int]:
    """Extract deterministic architectural proportions and surface defect candidates via OpenCV."""
    try:
        with Image.open(BytesIO(raw_bytes)) as pil_img:
            width_px, height_px = pil_img.size
            pil_img.verify()
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError("Uploaded file is not a valid PNG/JPG/WEBP image") from exc

    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Unable to decode construction photo bytes")

    h, w = bgr.shape[:2]
    if min(w, h) < 160 or max(w, h) < 200:
        raise ValueError("Photo resolution is too small (<200px) for building analysis; upload a clearer site photo.")
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    if is_likely_ui_screenshot(bgr, gray):
        raise ValueError("This looks like a screenshot, upload a real site photo")
    lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    edges_check = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 55, 165)
    if float(np.std(gray)) < 4.5 or (lap_var < 6.0 and float(np.mean(edges_check > 0)) < 0.004):
        raise ValueError(
            "Photo is too blurry or has no identifiable building structure; upload a sharper construction photo."
        )
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)

    sobel_y = np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
    row_energy = sobel_y.mean(axis=1)
    row_smooth = np.convolve(row_energy, np.ones(max(3, h // 40)) / max(3, h // 40), mode="same")
    thresh = float(np.mean(row_smooth) + 0.65 * np.std(row_smooth))
    peaks = 0
    in_peak = False
    for val in row_smooth:
        if val > thresh and not in_peak:
            peaks += 1
            in_peak = True
        elif val <= thresh * 0.85:
            in_peak = False

    aspect = w / max(1, h)
    floors = int(np.clip(round(max(1.0, min(8.0, peaks / 2.2 if aspect < 1.15 else peaks / 3.0))), 1, 8))
    if aspect < 0.72 and floors < 3:
        floors = 3

    plot_width = round(float(np.clip(11.0 + aspect * 5.2, 8.0, 26.0)), 1)
    plot_depth = round(float(np.clip(plot_width * (0.78 if aspect > 1.2 else 0.88), 8.0, 22.0)), 1)
    floor_height = 3.2 if floors <= 4 else 3.4

    sat_mean = float(hsv[:, :, 1].mean())
    blue_ratio = float(np.mean((hsv[:, :, 0] >= 85) & (hsv[:, :, 0] <= 130) & (hsv[:, :, 1] > 45)))
    if blue_ratio > 0.18:
        structural_system = "composite"
    elif sat_mean < 42.0:
        structural_system = "steel" if blue_ratio > 0.08 else "rcc"
    else:
        structural_system = "rcc"

    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 55, 165)
    thirds = np.array_split(edges, 3, axis=1)
    l_mass, c_mass, r_mass = [float(t.mean()) if t.size > 0 else 0.0 for t in thirds]
    if abs(l_mass - r_mass) > max(l_mass, r_mass) * 0.35:
        footprint_shape = "l-shape"
    elif c_mass < min(l_mass, r_mass) * 0.72 and min(l_mass, r_mass) > 1.0:
        footprint_shape = "u-shape"
    else:
        footprint_shape = "rectangle"

    defects = extract_surface_defect_candidates(gray, max_candidates=4)
    clean_title = (custom_name or "").strip() or f"Photo BIM Structure ({floors}F {footprint_shape.upper()})"
    geo = {
        "building_name": clean_title,
        "footprint_shape": footprint_shape,
        "foundation_type": "piles" if floors >= 5 else "raft",
        "structural_system": structural_system,
        "floors": floors,
        "plot_width_m": plot_width,
        "plot_depth_m": plot_depth,
        "floor_height_m": floor_height,
        "pillars_per_floor": 6 if plot_width >= 16.0 else 4,
        "summary": (
            f"OpenCV photogrammetry estimated a {floors}-floor {structural_system.upper()} "
            f"{footprint_shape} structure (~{plot_width}m x {plot_depth}m) "
            f"with {len(defects)} candidate area(s) for human review."
        ),
    }
    return geo, defects, width_px, height_px


def _try_gemini_photo_analysis(
    raw_bytes: bytes,
    mime_type: str,
    api_key: str,
    fallback_geo: dict[str, Any],
) -> tuple[dict[str, Any], list[PhotoDetectedDefect]] | None:
    """Optionally enrich photo-to-BIM extraction & candidate localization with Gemini Vision."""
    if not api_key.strip():
        return None
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key.strip())
        prompt = (
            "You are a structural BIM & construction QA inspector analyzing an uploaded building/construction photo.\n"
            "Return STRICT JSON only (no markdown fences) with schema:\n"
            "{\n"
            '  "building_name": "short descriptive structural name",\n'
            '  "footprint_shape": one of ["rectangle","l-shape","u-shape",'
            '"t-shape","h-shape","hexagon","y-wing","cylinder"],\n'
            '  "foundation_type": one of ["raft","piles","footings"],\n'
            '  "structural_system": one of ["rcc","steel","composite"],\n'
            '  "floors": integer 1..12,\n'
            '  "plot_width_m": number 6..40,\n'
            '  "plot_depth_m": number 6..35,\n'
            '  "floor_height_m": number 2.4..6.0,\n'
            '  "pillars_per_floor": integer 4 or 6,\n'
            '  "summary": "2-sentence construction & structural observation noting photo estimation limits",\n'
            '  "defects": [\n'
            "    {\n"
            '      "title": "short candidate title",\n'
            '      "defect_type": "Structural Crack | Spalling | Exposed Rebar | Dampness | Formwork Alignment",\n'
            '      "severity": "critical | minor | uncertain",\n'
            '      "confidence": number 0.2..0.95,\n'
            '      "bbox_x_pct": 0..90,\n'
            '      "bbox_y_pct": 0..90,\n'
            '      "bbox_w_pct": 5..60,\n'
            '      "bbox_h_pct": 5..60,\n'
            '      "metric_label": "short visual estimate",\n'
            '      "notes": "concise candidate note for human review"\n'
            "    }\n"
            "  ]\n"
            "}"
        )
        user_content = types.Content(
            role="user",
            parts=[
                types.Part.from_bytes(data=raw_bytes, mime_type=mime_type),
                types.Part.from_text(text=prompt),
            ],
        )
        resp = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=user_content,
            config=types.GenerateContentConfig(response_mime_type="application/json", temperature=0.2),
        )
        parsed = json.loads(resp.text or "{}")
        if not isinstance(parsed, dict):
            return None

        shape = str(parsed.get("footprint_shape", fallback_geo["footprint_shape"])).lower()
        if shape not in VALID_SHAPES:
            shape = str(fallback_geo["footprint_shape"])
        foundation = str(parsed.get("foundation_type", fallback_geo["foundation_type"])).lower()
        if foundation not in VALID_FOUNDATIONS:
            foundation = str(fallback_geo["foundation_type"])
        system = str(parsed.get("structural_system", fallback_geo["structural_system"])).lower()
        if system not in VALID_SYSTEMS:
            system = str(fallback_geo["structural_system"])

        floors = int(np.clip(int(parsed.get("floors", fallback_geo["floors"])), 1, 12))
        width_m = round(float(np.clip(float(parsed.get("plot_width_m", fallback_geo["plot_width_m"])), 6.0, 45.0)), 1)
        depth_m = round(float(np.clip(float(parsed.get("plot_depth_m", fallback_geo["plot_depth_m"])), 6.0, 40.0)), 1)
        floor_h = round(
            float(np.clip(float(parsed.get("floor_height_m", fallback_geo["floor_height_m"])), 2.4, 6.0)), 2
        )
        pillars = 6 if int(parsed.get("pillars_per_floor", 4)) >= 6 else 4

        geo = {
            "building_name": str(parsed.get("building_name") or fallback_geo["building_name"])[:120],
            "footprint_shape": shape,
            "foundation_type": foundation,
            "structural_system": system,
            "floors": floors,
            "plot_width_m": width_m,
            "plot_depth_m": depth_m,
            "floor_height_m": floor_h,
            "pillars_per_floor": pillars,
            "summary": str(parsed.get("summary") or fallback_geo["summary"])[:500],
        }

        defects: list[PhotoDetectedDefect] = []
        raw_defects = parsed.get("defects", [])
        if isinstance(raw_defects, list):
            for item in raw_defects[:6]:
                if not isinstance(item, dict):
                    continue
                sev = str(item.get("severity", "uncertain")).lower()
                if sev not in VALID_SEVERITIES:
                    sev = "uncertain"
                bx = round(float(np.clip(float(item.get("bbox_x_pct", 15.0)), 0.0, 92.0)), 2)
                by = round(float(np.clip(float(item.get("bbox_y_pct", 15.0)), 0.0, 92.0)), 2)
                bw = round(float(np.clip(float(item.get("bbox_w_pct", 20.0)), 3.0, 98.0 - bx)), 2)
                bh = round(float(np.clip(float(item.get("bbox_h_pct", 20.0)), 3.0, 98.0 - by)), 2)
                conf = round(float(np.clip(float(item.get("confidence", 0.62)), 0.15, 0.95)), 2)
                defects.append(
                    PhotoDetectedDefect(
                        title=str(item.get("title", "Observed Anomaly"))[:120],
                        defect_type=str(item.get("defect_type", "Surface Inspection"))[:80],
                        severity=sev,
                        bbox_x_pct=bx,
                        bbox_y_pct=by,
                        bbox_w_pct=bw,
                        bbox_h_pct=bh,
                        metric_label=str(item.get("metric_label", "Vision candidate"))[:60],
                        notes=str(
                            item.get("notes", "Vision-assisted candidate area for human review; confirm on site.")
                        )[:500],
                        confidence=conf,
                        review_status="unreviewed",
                    )
                )
        return geo, defects
    except Exception as exc:
        log_event(logger, logging.WARNING, "photo_bim.gemini_fallback", error_type=type(exc).__name__)
        return None


def analyze_building_photo(
    raw_bytes: bytes,
    *,
    ext: str,
    gemini_api_key: str = "",
    custom_name: str | None = None,
    known_height_m: float | None = None,
    known_floor_height_m: float | None = None,
    known_width_m: float | None = None,
) -> PhotoBimAnalysis:
    """Analyze a construction photo into calibrated/unscaled 3D BIM spec, conceptual +/-30% BOQ, and candidates."""
    if known_floor_height_m is not None and not (2.4 <= known_floor_height_m <= 6.0):
        raise ValueError("Typical floor height must be between 2.4m and 6.0m")
    if known_height_m is not None and not (2.4 <= known_height_m <= 220.0):
        raise ValueError("Known building height must be between 2.4m and 220.0m")
    if known_width_m is not None and not (3.0 <= known_width_m <= 200.0):
        raise ValueError("Known facade width must be between 3.0m and 200.0m")

    cv_geo, cv_defects, width_px, height_px = _analyze_with_opencv(raw_bytes, custom_name=custom_name)
    mime_map = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
    mime = mime_map.get(ext.lower(), "image/jpeg")

    gemini_result = _try_gemini_photo_analysis(raw_bytes, mime, gemini_api_key, cv_geo)
    if gemini_result is not None:
        geo, defects = gemini_result
        mode = "gemini_vision"
        if not defects:
            defects = cv_defects
        if custom_name and custom_name.strip():
            geo["building_name"] = custom_name.strip()[:120]
    else:
        geo, defects = cv_geo, cv_defects
        mode = "opencv_photogrammetry"

    floors = int(geo["floors"])
    floor_h = float(geo["floor_height_m"])
    plot_width = float(geo["plot_width_m"])
    plot_depth = float(geo["plot_depth_m"])

    has_scale = any(v is not None for v in (known_height_m, known_floor_height_m, known_width_m))
    if known_floor_height_m is not None:
        floor_h = round(float(known_floor_height_m), 2)
    if known_height_m is not None:
        if known_floor_height_m is None:
            floor_h = round(float(np.clip(known_height_m / max(1, floors), 2.4, 6.0)), 2)
        else:
            floors = max(1, min(60, round(known_height_m / floor_h)))
    if known_width_m is not None:
        aspect_ratio = plot_depth / max(1.0, plot_width)
        plot_width = round(float(known_width_m), 1)
        plot_depth = round(float(np.clip(plot_width * aspect_ratio, 4.0, 200.0)), 1)

    res_bonus = 0.08 if min(width_px, height_px) >= 480 else 0.0
    if has_scale:
        scale_status = "calibrated"
        base_conf = 0.72 if mode == "gemini_vision" else 0.64
        confidence = round(float(np.clip(base_conf + res_bonus, 0.55, 0.88)), 2)
        accuracy_note = (
            f"Calibrated against user reference dimension ({conceptual_estimate_label()}). {SURVEY_DISCLAIMER}"
        )
    else:
        scale_status = "unscaled"
        confidence = round(float(np.clip(0.34 + res_bonus, 0.25, 0.48)), 2)
        accuracy_note = (
            f"UNSCALED single-photo approximation (no metric reference provided; {conceptual_estimate_label()}). "
            f"{SURVEY_DISCLAIMER}"
        )

    concrete_m3, steel_tonnes, glazing_m2, gfa_m2, cost_inr, cost_usd = compute_photo_boq_estimate(
        plot_width_m=plot_width,
        plot_depth_m=plot_depth,
        floors=floors,
        footprint_shape=str(geo["footprint_shape"]),
        structural_system=str(geo["structural_system"]),
        foundation_type=str(geo["foundation_type"]),
        pillars_per_floor=int(geo["pillars_per_floor"]),
    )
    unc_pct = int(settings.COST_UNCERTAINTY_PCT)
    low_mult = max(0.1, 1.0 - (unc_pct / 100.0))
    high_mult = 1.0 + (unc_pct / 100.0)

    return PhotoBimAnalysis(
        analysis_mode=mode,
        building_name=str(geo["building_name"]),
        footprint_shape=str(geo["footprint_shape"]),
        foundation_type=str(geo["foundation_type"]),
        structural_system=str(geo["structural_system"]),
        floors=floors,
        plot_width_m=plot_width,
        plot_depth_m=plot_depth,
        floor_height_m=floor_h,
        pillars_per_floor=int(geo["pillars_per_floor"]),
        width_px=width_px,
        height_px=height_px,
        concrete_m3=concrete_m3,
        steel_tonnes=steel_tonnes,
        glazing_m2=glazing_m2,
        gross_floor_area_m2=gfa_m2,
        estimated_cost_inr=cost_inr,
        estimated_cost_inr_low=round(cost_inr * low_mult, 0),
        estimated_cost_inr_high=round(cost_inr * high_mult, 0),
        estimated_cost_usd=cost_usd,
        estimated_cost_usd_low=round(cost_usd * low_mult, 0),
        estimated_cost_usd_high=round(cost_usd * high_mult, 0),
        scaled=has_scale,
        scale_status=scale_status,
        confidence=confidence,
        accuracy_note=accuracy_note,
        cost_label=conceptual_estimate_label(),
        uncertainty_pct=unc_pct,
        summary=str(geo["summary"]),
        defects=defects,
    )
