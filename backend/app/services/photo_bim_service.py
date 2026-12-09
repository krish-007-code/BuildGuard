from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from io import BytesIO
from typing import Any

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError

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
    estimated_cost_usd: float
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
) -> tuple[float, float, float, float, float, float]:
    """Compute deterministic structural BOQ quantities and INR/USD cost estimate."""
    fill = SHAPE_FILL_FACTORS.get(footprint_shape, 1.0)
    gfa_m2 = round(plot_width_m * plot_depth_m * fill * floors, 1)
    pillar_elements = floors * pillars_per_floor
    foundation_mult = {"piles": 1.18, "raft": 1.08, "footings": 1.0}.get(foundation_type, 1.05)
    sys_steel_mult = {"steel": 1.55, "composite": 1.32, "rcc": 1.0}.get(structural_system, 1.0)

    concrete_m3 = round((gfa_m2 * 0.28 + pillar_elements * 1.15) * foundation_mult, 1)
    steel_tonnes = round(concrete_m3 * 0.115 * sys_steel_mult, 1)
    glazing_m2 = round((2.0 * (plot_width_m + plot_depth_m)) * (floors * 2.1) * 0.35, 1)

    # Standard deterministic civil BOQ unit rates (INR / m3 concrete, INR / tonne rebar, finishes + MEP)
    cost_inr = round(
        concrete_m3 * 7600.0 + steel_tonnes * 69500.0 + glazing_m2 * 4850.0 + gfa_m2 * 14500.0,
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
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)

    # Estimate architectural proportions and floor periodicity from Sobel horizontal bands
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

    # Material inference from color/saturation distribution
    sat_mean = float(hsv[:, :, 1].mean())
    blue_ratio = float(np.mean((hsv[:, :, 0] >= 85) & (hsv[:, :, 0] <= 130) & (hsv[:, :, 1] > 45)))
    if blue_ratio > 0.18:
        structural_system = "composite"
    elif sat_mean < 42.0:
        structural_system = "steel" if blue_ratio > 0.08 else "rcc"
    else:
        structural_system = "rcc"

    # Shape estimate from foreground massing distribution
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 55, 165)
    thirds = np.array_split(edges, 3, axis=1)
    l_mass, c_mass, r_mass = [float(t.mean()) if t.size > 0 else 0.0 for t in thirds]
    if abs(l_mass - r_mass) > max(l_mass, r_mass) * 0.35:
        footprint_shape = "l-shape"
    elif c_mass < min(l_mass, r_mass) * 0.72 and min(l_mass, r_mass) > 1.0:
        footprint_shape = "u-shape"
    else:
        footprint_shape = "rectangle"

    # Surface defect / anomaly detection using morphological crack & spall contours
    dilated = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)
    contours, _ = cv2.findContours(dilated, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    defects: list[PhotoDetectedDefect] = []
    min_area = (w * h) * 0.0012
    max_area = (w * h) * 0.35
    seen_boxes: list[tuple[int, int, int, int]] = []
    for cnt in sorted(contours, key=cv2.contourArea, reverse=True):
        x, y, cw, ch = cv2.boundingRect(cnt)
        area = cw * ch
        if area < min_area or area > max_area:
            continue
        # Skip nearly duplicate / concentric boxes already captured
        if any(
            abs(x - sx) < w * 0.04 and abs(y - sy) < h * 0.04 and abs(cw - sw) < w * 0.06
            for sx, sy, sw, _ in seen_boxes
        ):
            continue
        seen_boxes.append((x, y, cw, ch))
        roi = gray[y : y + ch, x : x + cw]
        contrast_pct = round(float(np.std(roi) / max(1.0, float(np.mean(roi))) * 100.0), 1)
        ratio = max(cw, ch) / max(1, min(cw, ch))
        if ratio >= 2.8:
            d_type = "Surface Crack / Linear Seam"
            title = f"Linear Anomaly #{len(defects) + 1}"
            sev = "critical" if contrast_pct > 36.0 else "minor"
        elif float(np.mean(roi)) < float(np.mean(gray)) * 0.72:
            d_type = "Honeycomb / Moisture Void"
            title = f"Dark Masonry/Concrete Zone #{len(defects) + 1}"
            sev = "minor" if contrast_pct > 25.0 else "uncertain"
        else:
            d_type = "Facade / Formwork Irregularity"
            title = f"Surface Region #{len(defects) + 1}"
            sev = "uncertain"

        defects.append(
            PhotoDetectedDefect(
                title=title,
                defect_type=d_type,
                severity=sev,
                bbox_x_pct=round((x / w) * 100.0, 2),
                bbox_y_pct=round((y / h) * 100.0, 2),
                bbox_w_pct=round((cw / w) * 100.0, 2),
                bbox_h_pct=round((ch / h) * 100.0, 2),
                metric_label=f"Contrast {contrast_pct}%",
                notes="OpenCV edge/contrast anomaly candidate extracted from photo; inspect on site.",
            )
        )
        if len(defects) >= 4:
            break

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
            f"with {len(defects)} visual inspection zone(s)."
        ),
    }
    return geo, defects, width_px, height_px


def _try_gemini_photo_analysis(
    raw_bytes: bytes,
    mime_type: str,
    api_key: str,
    fallback_geo: dict[str, Any],
) -> tuple[dict[str, Any], list[PhotoDetectedDefect]] | None:
    """Optionally enrich photo-to-BIM extraction & defect localization with Gemini Vision."""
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
            '  "floor_height_m": number 2.8..4.5,\n'
            '  "pillars_per_floor": integer 4 or 6,\n'
            '  "summary": "2-sentence construction & structural observation noting photo estimation limits",\n'
            '  "defects": [\n'
            "    {\n"
            '      "title": "short defect title",\n'
            '      "defect_type": "Structural Crack | Spalling | Exposed Rebar | Dampness | Formwork Alignment",\n'
            '      "severity": "critical | minor | uncertain",\n'
            '      "bbox_x_pct": 0..90,\n'
            '      "bbox_y_pct": 0..90,\n'
            '      "bbox_w_pct": 5..60,\n'
            '      "bbox_h_pct": 5..60,\n'
            '      "metric_label": "short visual estimate",\n'
            '      "notes": "concise engineering note"\n'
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
            float(np.clip(float(parsed.get("floor_height_m", fallback_geo["floor_height_m"])), 2.8, 4.5)), 2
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
                defects.append(
                    PhotoDetectedDefect(
                        title=str(item.get("title", "Observed Anomaly"))[:120],
                        defect_type=str(item.get("defect_type", "Surface Inspection"))[:80],
                        severity=sev,
                        bbox_x_pct=bx,
                        bbox_y_pct=by,
                        bbox_w_pct=bw,
                        bbox_h_pct=bh,
                        metric_label=str(item.get("metric_label", "Vision check"))[:60],
                        notes=str(item.get("notes", "Vision-assisted finding; confirm with on-site inspection."))[:500],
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
) -> PhotoBimAnalysis:
    """Analyze a construction/building photo into a 3D BIM model specification, BOQ cost estimate, and defects."""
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

    concrete_m3, steel_tonnes, glazing_m2, gfa_m2, cost_inr, cost_usd = compute_photo_boq_estimate(
        plot_width_m=float(geo["plot_width_m"]),
        plot_depth_m=float(geo["plot_depth_m"]),
        floors=int(geo["floors"]),
        footprint_shape=str(geo["footprint_shape"]),
        structural_system=str(geo["structural_system"]),
        foundation_type=str(geo["foundation_type"]),
        pillars_per_floor=int(geo["pillars_per_floor"]),
    )

    return PhotoBimAnalysis(
        analysis_mode=mode,
        building_name=str(geo["building_name"]),
        footprint_shape=str(geo["footprint_shape"]),
        foundation_type=str(geo["foundation_type"]),
        structural_system=str(geo["structural_system"]),
        floors=int(geo["floors"]),
        plot_width_m=float(geo["plot_width_m"]),
        plot_depth_m=float(geo["plot_depth_m"]),
        floor_height_m=float(geo["floor_height_m"]),
        pillars_per_floor=int(geo["pillars_per_floor"]),
        width_px=width_px,
        height_px=height_px,
        concrete_m3=concrete_m3,
        steel_tonnes=steel_tonnes,
        glazing_m2=glazing_m2,
        gross_floor_area_m2=gfa_m2,
        estimated_cost_inr=cost_inr,
        estimated_cost_usd=cost_usd,
        summary=str(geo["summary"]),
        defects=defects,
    )
