from __future__ import annotations

import base64
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from typing import Any

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches, Pt

from app.models.entities import (
    AlignmentRun,
    BuildDesign,
    Defect,
    Deviation,
    Element,
    Level,
    Project,
    Review,
    Setting,
)
from app.services.floor_inspector import inspect_project_floors
from app.services.photo_bim_service import SURVEY_DISCLAIMER, compute_photo_boq_estimate, conceptual_estimate_label

_OBSIDIAN = RGBColor(0x14, 0x15, 0x13)
_GOLD = RGBColor(0xF7, 0xCE, 0x1E)
_CREAM = RGBColor(0xF7, 0xF5, 0xEE)
_SURFACE = RGBColor(0xFF, 0xFF, 0xFF)
_INK = RGBColor(0x17, 0x17, 0x15)
_MUTED = RGBColor(0x5C, 0x5B, 0x55)
_BORDER = RGBColor(0xD6, 0xD2, 0xC4)


def _set_slide_bg(slide: Any, color: RGBColor) -> None:
    bg = slide.background
    fill = bg.fill
    fill.solid()
    fill.fore_color.rgb = color


def _add_header(slide: Any, title: str, subtitle: str = "") -> None:
    bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(0), Inches(13.333), Inches(1.05))
    bar.fill.solid()
    bar.fill.fore_color.rgb = _OBSIDIAN
    bar.line.fill.background()

    accent = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0), Inches(1.05), Inches(13.333), Inches(0.06))
    accent.fill.solid()
    accent.fill.fore_color.rgb = _GOLD
    accent.line.fill.background()

    tb = slide.shapes.add_textbox(Inches(0.6), Inches(0.18), Inches(10.5), Inches(0.75))
    tf = tb.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]
    p.text = title
    p.font.size = Pt(22)
    p.font.bold = True
    p.font.color.rgb = _GOLD
    if subtitle:
        p2 = tf.add_paragraph()
        p2.text = subtitle
        p2.font.size = Pt(11)
        p2.font.color.rgb = RGBColor(0xD1, 0xCF, 0xC7)


def _add_card(
    slide: Any, left: float, top: float, width: float, height: float, label: str, value: str, sub: str = ""
) -> None:
    card = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height))
    card.fill.solid()
    card.fill.fore_color.rgb = _SURFACE
    card.line.color.rgb = _BORDER
    card.line.width = Pt(1)

    tb = slide.shapes.add_textbox(Inches(left + 0.18), Inches(top + 0.15), Inches(width - 0.36), Inches(height - 0.3))
    tf = tb.text_frame
    tf.word_wrap = True
    p0 = tf.paragraphs[0]
    p0.text = label
    p0.font.size = Pt(11)
    p0.font.bold = True
    p0.font.color.rgb = _MUTED

    p1 = tf.add_paragraph()
    p1.text = value
    p1.font.size = Pt(20)
    p1.font.bold = True
    p1.font.color.rgb = _INK

    if sub:
        p2 = tf.add_paragraph()
        p2.text = sub
        p2.font.size = Pt(10)
        p2.font.color.rgb = _MUTED


def build_project_pptx(
    out_path: Path,
    *,
    project: Project,
    levels: list[Level],
    elements: list[Element],
    deviations: list[Deviation],
    reviews: list[Review],
    defects: list[Defect],
    latest_run: AlignmentRun | None,
    reviewer_name: str,
    snapshots_b64: list[str],
    design: BuildDesign | None = None,
    settings_row: Setting | None = None,
) -> Path:
    """Generate a widescreen executive PowerPoint presentation for the active BuildGuard project."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]

    inspection = inspect_project_floors(
        None,
        project,
        design=design,
        levels=levels,
        elements=elements,
        deviations=deviations,
        reviews=reviews,
        defects=defects,
        latest_run=latest_run,
        settings_row=settings_row,
    )
    b = inspection["building_details"]
    verdict_counts = inspection["verdict_counts"]
    counts = inspection["dev_counts"]
    floor_reports = inspection["floor_reports"]
    now_str = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    is_sample = bool(project.is_sample or project.is_demo)

    # Slide 1: Title Slide
    s1 = prs.slides.add_slide(blank)
    _set_slide_bg(s1, _OBSIDIAN)
    badge = s1.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.8), Inches(1.1), Inches(3.2), Inches(0.45))
    badge.fill.solid()
    badge.fill.fore_color.rgb = _GOLD
    badge.line.fill.background()
    btf = badge.text_frame
    bp = btf.paragraphs[0]
    bp.text = "BUILDGUARD AI · BIM × LiDAR"
    bp.font.size = Pt(12)
    bp.font.bold = True
    bp.font.color.rgb = _OBSIDIAN

    title_box = s1.shapes.add_textbox(Inches(0.8), Inches(2.0), Inches(11.6), Inches(2.2))
    ttf = title_box.text_frame
    ttf.word_wrap = True
    tp = ttf.paragraphs[0]
    tp.text = project.name
    tp.font.size = Pt(38)
    tp.font.bold = True
    tp.font.color.rgb = _SURFACE
    sp = ttf.add_paragraph()
    sp.text = (
        f"{str(b['footprint_shape']).title()} · {str(b['structural_system']).upper()} · "
        f"{b['floor_count']} Floors · {project.location or 'Site Location'}"
    )
    sp.font.size = Pt(18)
    sp.font.color.rgb = _GOLD

    meta_box = s1.shapes.add_textbox(Inches(0.8), Inches(5.3), Inches(11.6), Inches(1.3))
    mtf = meta_box.text_frame
    mtf.word_wrap = True
    mp = mtf.paragraphs[0]
    mp.text = f"Prepared by: {reviewer_name}   |   Client: {project.client or 'N/A'}   |   Generated: {now_str}"
    mp.font.size = Pt(13)
    mp.font.color.rgb = RGBColor(0xD1, 0xCF, 0xC7)
    if is_sample:
        mp2 = mtf.add_paragraph()
        mp2.text = "SAMPLE PROJECT DATA — NOT A REAL FIELD MEASUREMENT"
        mp2.font.size = Pt(12)
        mp2.font.bold = True
        mp2.font.color.rgb = _GOLD

    # Slide 2: Project KPI Summary
    s2 = prs.slides.add_slide(blank)
    _set_slide_bg(s2, _CREAM)
    _add_header(
        s2, f"Project Summary — {project.name}", "Structural dimensions, LiDAR scan tolerance, and review progress"
    )
    rmse_txt = (
        f"{latest_run.inlier_rmse_m * 1000:.1f} mm"
        if latest_run and latest_run.inlier_rmse_m is not None
        else "Not scanned"
    )
    compliance_txt = (
        f"{round((counts['match'] / max(1, len(deviations))) * 100)}% Match" if deviations else "No scan deviations"
    )
    _add_card(
        s2,
        0.6,
        1.5,
        2.9,
        1.65,
        "Dimensions & Massing",
        f"{b['plot_width_m']}×{b['plot_depth_m']} m",
        f"{b['floor_count']} Floors · {b['total_height_m']} m height",
    )
    _add_card(
        s2,
        3.7,
        1.5,
        2.9,
        1.65,
        "Gross Floor Area",
        f"{b['gross_floor_area_m2']} m²",
        f"{b['total_elements']} BIM elements ({b['pillar_count']} pillars)",
    )
    _add_card(s2, 6.8, 1.5, 2.9, 1.65, "Scan Alignment RMSE", rmse_txt, compliance_txt)
    _add_card(
        s2,
        9.9,
        1.5,
        2.8,
        1.65,
        "Engineer Verdicts",
        f"{verdict_counts['Verified']} Verified",
        f"{verdict_counts['Flagged']} Flagged · {verdict_counts['Pending']} Pending",
    )

    if floor_reports:
        rows_count = min(len(floor_reports) + 1, 7)
        tbl_shape = s2.shapes.add_table(rows_count, 6, Inches(0.6), Inches(3.55), Inches(12.1), Inches(3.25))
        tbl = tbl_shape.table
        headers = ["Floor", "Level Name", "Height / Elev", "Elements", "Verdicts (V/F/P)", "Status"]
        for c_i, h_txt in enumerate(headers):
            cell = tbl.cell(0, c_i)
            cell.fill.solid()
            cell.fill.fore_color.rgb = _OBSIDIAN
            p = cell.text_frame.paragraphs[0]
            p.text = h_txt
            p.font.size = Pt(11)
            p.font.bold = True
            p.font.color.rgb = _GOLD
        for r_i, fl in enumerate(floor_reports[:6], start=1):
            vals = [
                str(fl["floor_code"]),
                str(fl["floor_name"]),
                f"{fl['height_m']}m / {fl['elevation_m']}m",
                str(fl["total_items"]),
                f"{fl['verified_count']}V / {fl['flagged_count']}F / {fl['pending_count']}P",
                str(fl["status"]),
            ]
            for c_i, val in enumerate(vals):
                p = tbl.cell(r_i, c_i).text_frame.paragraphs[0]
                p.text = val
                p.font.size = Pt(10)
                p.font.color.rgb = _INK

    # Slide 3: 3D Structural Twin Snapshot
    s3 = prs.slides.add_slide(blank)
    _set_slide_bg(s3, _CREAM)
    _add_header(
        s3,
        "3D Structural Twin & Geometry View",
        f"Footprint: {str(b['footprint_shape']).title()} · Foundation: {str(b['foundation_type']).title()}",
    )
    image_added = False
    for b64 in snapshots_b64[:1]:
        if len(b64) > 6_000_000:
            continue
        try:
            raw_b64 = b64.split(",", 1)[1] if "," in b64 else b64
            img_stream = BytesIO(base64.b64decode(raw_b64))
            s3.shapes.add_picture(img_stream, Inches(0.8), Inches(1.45), width=Inches(8.5))
            image_added = True
        except Exception:
            image_added = False
    if not image_added:
        placeholder = s3.shapes.add_textbox(Inches(0.8), Inches(2.5), Inches(8.2), Inches(2.0))
        p = placeholder.text_frame.paragraphs[0]
        p.text = "No live 3D snapshot was attached at export time. Open Dashboard or Scan & Compare to capture one."
        p.font.size = Pt(14)
        p.font.color.rgb = _MUTED
    _add_card(
        s3,
        9.6,
        1.5,
        3.1,
        1.55,
        "Structural System",
        str(b["structural_system"]).upper(),
        f"{b['foundation_type']} foundation",
    )
    _add_card(
        s3,
        9.6,
        3.25,
        3.1,
        1.55,
        "Scan Deviation Tally",
        f"Match {counts['match']} · Crit {counts['critical']}",
        f"Minor {counts['minor']} · Missing {counts['missing']}",
    )
    _add_card(
        s3,
        9.6,
        5.0,
        3.1,
        1.55,
        "Pillar Span Range",
        str(b["pillar_span_range"]),
        f"{b['pillar_count']} structural columns",
    )

    # Slide 4: Defect Highlights
    s4 = prs.slides.add_slide(blank)
    _set_slide_bg(s4, _CREAM)
    _add_header(
        s4,
        "DefectVision Candidate Areas for Human Review",
        f"{len(defects)} recorded candidate(s) requiring engineer sign-off",
    )
    if defects:
        d_rows = min(len(defects) + 1, 8)
        dtbl = s4.shapes.add_table(d_rows, 6, Inches(0.6), Inches(1.5), Inches(12.1), Inches(5.1)).table
        for c_i, h_txt in enumerate(["Candidate Title", "Type", "Severity", "Confidence", "Status", "Assigned To"]):
            cell = dtbl.cell(0, c_i)
            cell.fill.solid()
            cell.fill.fore_color.rgb = _OBSIDIAN
            p = cell.text_frame.paragraphs[0]
            p.text = h_txt
            p.font.size = Pt(11)
            p.font.bold = True
            p.font.color.rgb = _GOLD
        for r_i, df in enumerate(defects[:7], start=1):
            vals = [
                df.title[:40],
                df.defect_type,
                df.severity.upper(),
                f"{round((df.confidence or 0.5) * 100)}%",
                df.review_status,
                df.assigned_to or "Unassigned",
            ]
            for c_i, val in enumerate(vals):
                p = dtbl.cell(r_i, c_i).text_frame.paragraphs[0]
                p.text = val
                p.font.size = Pt(10)
                p.font.color.rgb = _INK
    else:
        empty_tb = s4.shapes.add_textbox(Inches(0.8), Inches(2.4), Inches(11.5), Inches(1.5))
        ep = empty_tb.text_frame.paragraphs[0]
        ep.text = "No surface defect candidates are currently logged for this project."
        ep.font.size = Pt(15)
        ep.font.color.rgb = _MUTED

    # Slide 5: Cost & BOQ Summary
    s5 = prs.slides.add_slide(blank)
    _set_slide_bg(s5, _CREAM)
    _add_header(s5, "Conceptual Material & Cost BOQ Estimate", f"{conceptual_estimate_label()} · {SURVEY_DISCLAIMER}")
    pillars_per_fl = max(4, round(int(b["pillar_count"]) / max(1, int(b["floor_count"]))))
    c_m3, st_t, gl_m2, gfa_m2, cost_inr, cost_usd = compute_photo_boq_estimate(
        plot_width_m=float(b["plot_width_m"] or 12.0),
        plot_depth_m=float(b["plot_depth_m"] or 10.5),
        floors=max(1, int(b["floor_count"] or 1)),
        footprint_shape=str(b["footprint_shape"] or "rectangle"),
        structural_system=str(b["structural_system"] or "rcc"),
        foundation_type=str(b["foundation_type"] or "raft"),
        pillars_per_floor=pillars_per_fl,
        rate_overrides=project.boq_rates_json or None,
    )
    low_inr = round(cost_inr * 0.7)
    high_inr = round(cost_inr * 1.3)
    _add_card(
        s5,
        0.6,
        1.5,
        4.0,
        1.75,
        "Estimated Total Cost (INR)",
        f"₹{cost_inr:,.0f}",
        f"Range: ₹{low_inr:,.0f} – ₹{high_inr:,.0f} (±30%)",
    )
    _add_card(s5, 4.8, 1.5, 3.9, 1.75, "USD Equivalent (Screening)", f"${cost_usd:,.0f}", f"GFA: {gfa_m2:,.1f} m²")
    _add_card(
        s5,
        8.9,
        1.5,
        3.8,
        1.75,
        "Core Material Quantities",
        f"{c_m3:.1f} m³ Concrete",
        f"{st_t:.1f} t Steel · {gl_m2:.1f} m² Glazing",
    )

    rates = project.boq_rates_json or {}
    rate_tb = s5.shapes.add_textbox(Inches(0.6), Inches(3.7), Inches(12.1), Inches(2.8))
    rtf = rate_tb.text_frame
    rtf.word_wrap = True
    rp0 = rtf.paragraphs[0]
    rp0.text = "Applied BOQ Unit Rates & Assumptions"
    rp0.font.size = Pt(14)
    rp0.font.bold = True
    rp0.font.color.rgb = _INK
    for line in [
        f"• Concrete Unit Rate: ₹{float(rates.get('concrete_inr_m3', 7600)):,.0f} / m³",
        f"• Steel & Rebar Rate: ₹{float(rates.get('steel_inr_tonne', 69500)):,.0f} / tonne",
        f"• Glazing Curtain Rate: ₹{float(rates.get('glazing_inr_m2', 4850)):,.0f} / m²",
        f"• Civil / Finishing Base Rate: ₹{float(rates.get('finishing_inr_m2', 14500)):,.0f} / m² GFA",
        f"• Disclaimer: {SURVEY_DISCLAIMER}",
    ]:
        rp = rtf.add_paragraph()
        rp.text = line
        rp.font.size = Pt(12)
        rp.font.color.rgb = _MUTED

    # Slide 6: Recommendations & Sign-off
    s6 = prs.slides.add_slide(blank)
    _set_slide_bg(s6, _CREAM)
    _add_header(s6, "Engineering Recommendations & Sign-Off", f"Overall Decision: {inspection['overall_decision']}")
    rec_tb = s6.shapes.add_textbox(Inches(0.8), Inches(1.6), Inches(11.6), Inches(4.8))
    rectf = rec_tb.text_frame
    rectf.word_wrap = True
    unreviewed_cnt = sum(1 for d in defects if d.review_status == "unreviewed")
    rec_lines = [
        (
            f"1. Overall Inspection Status: {inspection['overall_decision']} "
            f"({verdict_counts['Verified']} Verified, {verdict_counts['Flagged']} Flagged, "
            f"{verdict_counts['Pending']} Pending)."
        ),
        (
            f"2. Critical / Missing Variances: {counts['critical']} Critical and "
            f"{counts['missing']} Missing element(s) require immediate on-site verification."
        ),
        (
            f"3. DefectVision Queue: {unreviewed_cnt} unreviewed candidate region(s) "
            "awaiting licensed engineering confirmation."
        ),
        (
            "4. Documentation & Audit Trail: Audit PDF, Site Inspection PDF, IFC4 BIM model, "
            "and BOQ CSV are available for archive export."
        ),
        f"5. Engineer Sign-Off: Reviewed by {reviewer_name} on {now_str}.",
    ]
    for idx, txt in enumerate(rec_lines):
        p = rectf.paragraphs[0] if idx == 0 else rectf.add_paragraph()
        p.text = txt
        p.font.size = Pt(14)
        p.font.color.rgb = _INK
        p.space_after = Pt(12)

    prs.save(str(out_path))
    return out_path
