from __future__ import annotations

import base64
from datetime import UTC, datetime
from html import escape
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    Image as RLImage,
)
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from sqlalchemy.orm import Session

from app.models.entities import (
    AlignmentRun,
    BuildDesign,
    Defect,
    Deviation,
    Element,
    Level,
    Photo,
    Project,
    Review,
    Setting,
)
from app.services.floor_inspector import inspect_project_floors
from app.services.photo_bim_service import SURVEY_DISCLAIMER, compute_photo_boq_estimate, conceptual_estimate_label

_OBSIDIAN = colors.HexColor("#141513")
_GOLD = colors.HexColor("#F7CE1E")
_CREAM = colors.HexColor("#F7F5EE")
_BORDER = colors.HexColor("#D6D2C4")
_ALT_ROW = colors.HexColor("#FAF8F2")
_VERIFIED_COLOR = colors.HexColor("#166534")
_FLAGGED_COLOR = colors.HexColor("#B91C1C")
_PENDING_COLOR = colors.HexColor("#9A3412")
_UNICODE_FONTS_CACHE: tuple[str, str] | None = None


def _resolve_unicode_fonts() -> tuple[str, str]:
    """Register Unicode TTF fonts supporting ₹ (INR) and Indic/Telugu text with Helvetica fallback."""
    global _UNICODE_FONTS_CACHE
    if _UNICODE_FONTS_CACHE is not None:
        return _UNICODE_FONTS_CACHE

    candidates: list[tuple[str, str, int]] = [
        ("C:/Windows/Fonts/Nirmala.ttc", "C:/Windows/Fonts/NirmalaB.ttf", 0),
        ("/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf", "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf", 0),
        ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 0),
    ]
    for reg_path, bold_path, sub_idx in candidates:
        p_reg = Path(reg_path)
        if not p_reg.is_file():
            continue
        try:
            reg_name = "BuildGuardUnicode"
            bold_name = "BuildGuardUnicodeBold"
            if reg_path.lower().endswith(".ttc"):
                pdfmetrics.registerFont(TTFont(reg_name, str(p_reg), subfontIndex=sub_idx))
                p_bold = Path(bold_path)
                if p_bold.is_file():
                    pdfmetrics.registerFont(TTFont(bold_name, str(p_bold)))
                else:
                    pdfmetrics.registerFont(TTFont(bold_name, str(p_reg), subfontIndex=min(1, sub_idx + 1)))
            else:
                pdfmetrics.registerFont(TTFont(reg_name, str(p_reg)))
                p_bold = Path(bold_path)
                if p_bold.is_file():
                    pdfmetrics.registerFont(TTFont(bold_name, str(p_bold)))
                else:
                    bold_name = reg_name
            _UNICODE_FONTS_CACHE = (reg_name, bold_name)
            return _UNICODE_FONTS_CACHE
        except Exception:
            continue

    _UNICODE_FONTS_CACHE = ("Helvetica", "Helvetica-Bold")
    return _UNICODE_FONTS_CACHE


def _status_color(status: str) -> Any:
    if status == "Verified":
        return _VERIFIED_COLOR
    if status == "Flagged":
        return _FLAGGED_COLOR
    return _PENDING_COLOR


def build_audit_pdf(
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
    db: Session | None = None,
) -> dict[str, Any]:
    """Generate a multi-page constructed building & floor-by-floor inspection PDF report."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(out_path),
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"BuildGuard AI Audit — {project.name}",
    )

    styles = getSampleStyleSheet()
    base_font, bold_font = _resolve_unicode_fonts()
    for style_key in ("Normal", "Title", "Heading1", "Heading2", "Heading3"):
        styles[style_key].fontName = bold_font if style_key != "Normal" else base_font
    cell_style = ParagraphStyle(
        "CellText",
        parent=styles["Normal"],
        fontName=base_font,
        fontSize=7.5,
        leading=9.5,
        textColor=colors.HexColor("#171715"),
    )
    cell_bold = ParagraphStyle(
        "CellBold",
        parent=cell_style,
        fontName=bold_font,
    )

    story: list[Any] = []
    now_str = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")

    inspection = inspect_project_floors(
        db,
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
    overall_decision = inspection["overall_decision"]

    story.append(Paragraph("BuildGuard AI — Constructed Building & Floor Inspection Report", styles["Title"]))
    if bool(project.is_sample or project.is_demo):
        story.append(
            Paragraph(
                "<b><font color='#B91C1C'>SAMPLE DATA, NOT A REAL MEASUREMENT:</font></b> "
                "This report summarizes a starter baseline template for illustration only.",
                styles["Normal"],
            )
        )
        story.append(Spacer(1, 2 * mm))
    if project.accuracy_note or project.reconstruction_confidence is not None:
        conf_pct = (
            f"{int(round(project.reconstruction_confidence * 100))}%"
            if project.reconstruction_confidence is not None
            else "N/A"
        )
        story.append(
            Paragraph(
                f"<b>{escape(conceptual_estimate_label())}</b> · Confidence: {conf_pct}<br/>"
                f"{escape(project.accuracy_note or '')}<br/>"
                f"<i>{escape(SURVEY_DISCLAIMER)}</i>",
                styles["Normal"],
            )
        )
        story.append(Spacer(1, 2 * mm))
    story.append(
        Paragraph(
            f"<b>Building:</b> {escape(b['building_name'])} | <b>Category:</b> {escape(project.category)} | "
            f"<b>Overall Verdict:</b> {escape(overall_decision)}",
            styles["Normal"],
        )
    )
    story.append(
        Paragraph(
            f"<b>Location:</b> {escape(project.location or 'N/A')} | <b>Client:</b> {escape(project.client or 'N/A')}",
            styles["Normal"],
        )
    )
    story.append(Paragraph(f"<b>Reviewer:</b> {escape(reviewer_name)} | <b>Generated:</b> {now_str}", styles["Normal"]))
    story.append(Spacer(1, 4 * mm))

    rmse_txt = (
        f"{latest_run.fitness:.3f} / {latest_run.inlier_rmse_m * 1000:.1f} mm"
        if latest_run and latest_run.fitness is not None and latest_run.inlier_rmse_m is not None
        else "Not scanned"
    )
    floor_span_label = f"{b['floor_count']} Floors (L1–L{b['floor_count']})" if b["floor_count"] > 0 else "0 Floors"

    spec_rows = [
        ["Constructed Building Spec", "Value", "Engineering & Inspection Metric", "Value"],
        [
            "Footprint & System",
            f"{str(b['footprint_shape']).title()} · {str(b['structural_system']).upper()}",
            "Foundation Type",
            str(b["foundation_type"]).title(),
        ],
        [
            "Building Dimensions",
            f"{b['plot_width_m']}m x {b['plot_depth_m']}m x {b['total_height_m']}m",
            "Floors & Area",
            f"{floor_span_label} · {b['gross_floor_area_m2']} m²",
        ],
        [
            "Material Quantities",
            f"Concrete {b['concrete_m3']} m³ · Steel {b['steel_tons']} t",
            "Pillar Span Range",
            f"{b['pillar_count']} pillars ({b['pillar_span_range']})",
        ],
        [
            "Total Items & Furniture",
            f"{b['total_elements']} items ({b['furniture_count']} Furniture)",
            "Alignment Fitness / RMSE",
            rmse_txt,
        ],
        [
            "AI / Review Verdicts",
            f"{verdict_counts['Verified']} Verified · {verdict_counts['Flagged']} Flagged",
            "Pending Confirmation",
            f"{verdict_counts['Pending']} Pending",
        ],
        [
            "Scan Tolerances",
            f"Match <= {b['match_threshold_mm']}mm · Minor <= {b['minor_threshold_mm']}mm",
            "Scan Outcomes",
            f"M:{counts['match']} Min:{counts['minor']} Crit:{counts['critical']} Miss:{counts['missing']}",
        ],
    ]
    spec_tbl = Table(spec_rows, colWidths=[42 * mm, 47 * mm, 44 * mm, 45 * mm])
    spec_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), _OBSIDIAN),
                ("TEXTCOLOR", (0, 0), (-1, 0), _GOLD),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.5, _BORDER),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, _ALT_ROW]),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ]
        )
    )
    story.append(spec_tbl)
    story.append(Spacer(1, 5 * mm))

    # Floor-by-Floor Summary Table (L1, L2, L3, ...)
    story.append(Paragraph("Floor-by-Floor Verification Summary (L1, L2, L3...)", styles["Heading2"]))
    story.append(Spacer(1, 2 * mm))
    if floor_reports:
        fl_rows: list[list[Any]] = [
            ["Floor", "Level Name", "Height / Elev", "Items", "Furniture", "Verified", "Flagged", "Pending", "Status"]
        ]
        fl_styles: list[tuple[Any, ...]] = [
            ("BACKGROUND", (0, 0), (-1, 0), _OBSIDIAN),
            ("TEXTCOLOR", (0, 0), (-1, 0), _GOLD),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 8),
            ("GRID", (0, 0), (-1, -1), 0.45, _BORDER),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, _ALT_ROW]),
            ("ALIGN", (3, 1), (7, -1), "CENTER"),
        ]
        for r_idx, fl in enumerate(floor_reports, start=1):
            fl_status = fl["status"]
            fl_rows.append(
                [
                    fl["floor_code"],
                    Paragraph(escape(fl["floor_name"]), cell_style),
                    f"{fl['height_m']}m / {fl['elevation_m']}m",
                    str(fl["total_items"]),
                    str(fl["furniture_count"]),
                    str(fl["verified_count"]),
                    str(fl["flagged_count"]),
                    str(fl["pending_count"]),
                    fl_status,
                ]
            )
            fl_styles.append(("TEXTCOLOR", (8, r_idx), (8, r_idx), _status_color(fl_status)))
            fl_styles.append(("FONTNAME", (8, r_idx), (8, r_idx), "Helvetica-Bold"))

        fl_tbl = Table(
            fl_rows,
            colWidths=[14 * mm, 44 * mm, 26 * mm, 14 * mm, 18 * mm, 15 * mm, 15 * mm, 15 * mm, 17 * mm],
            repeatRows=1,
        )
        fl_tbl.setStyle(TableStyle(fl_styles))
        story.append(fl_tbl)
    else:
        story.append(Paragraph("No floor levels recorded yet for this project.", styles["Normal"]))

    story.append(Spacer(1, 4 * mm))
    story.append(
        Paragraph(
            f"<i>{escape(conceptual_estimate_label())}. {escape(SURVEY_DISCLAIMER)} "
            "BuildGuard AI flags geometric deviations and candidate areas for human review against configured "
            "tolerances. Final site sign-off requires licensed structural review.</i>",
            styles["Normal"],
        )
    )

    # Page 2: 3D Digital Twin & Deviation Heatmap Snapshots
    story.append(PageBreak())
    story.append(Paragraph("3D Digital Twin & Deviation Heatmap Snapshots", styles["Heading1"]))
    story.append(Spacer(1, 3 * mm))

    added_snap = False
    for idx, b64 in enumerate(snapshots_b64[:4]):
        if len(b64) > 6_000_000:
            continue
        try:
            raw_b64 = b64.split(",", 1)[1] if "," in b64 else b64
            img_bytes = base64.b64decode(raw_b64)
            bio = BytesIO(img_bytes)
            rl_img = RLImage(bio, width=172 * mm, height=100 * mm, kind="proportional")
            story.append(Paragraph(f"Viewport Snapshot #{idx + 1}", styles["Heading3"]))
            story.append(rl_img)
            story.append(Spacer(1, 4 * mm))
            added_snap = True
        except Exception:
            continue

    if not added_snap:
        story.append(Paragraph("No 3D viewport snapshot was attached during report generation.", styles["Normal"]))

    # Page 3+: Detailed Per-Floor Item & Furniture Inspection (L1, L2, L3...)
    story.append(PageBreak())
    story.append(Paragraph("Floor-by-Floor Item, Furniture & Structural Inspection", styles["Heading1"]))
    story.append(
        Paragraph(
            f"<b>Building:</b> {escape(b['building_name'])} · "
            f"<b>Totals:</b> {verdict_counts['Verified']} Verified · "
            f"{verdict_counts['Flagged']} Flagged · "
            f"{verdict_counts['Pending']} Pending across {len(floor_reports)} floor section(s).",
            styles["Normal"],
        )
    )
    story.append(Spacer(1, 3 * mm))

    for fl in floor_reports:
        header_tbl = Table(
            [
                [
                    Paragraph(
                        f"<b>{escape(fl['floor_label'])}</b> — Height {fl['height_m']}m "
                        f"(Elev {fl['elevation_m']}m) | Items: {fl['total_items']} "
                        f"({fl['furniture_count']} Furniture, {fl['structural_count']} Structural)",
                        cell_bold,
                    ),
                    Paragraph(
                        f"<b>{fl['verified_count']} Verified · {fl['flagged_count']} Flagged · "
                        f"{fl['pending_count']} Pending</b>",
                        cell_bold,
                    ),
                ]
            ],
            colWidths=[116 * mm, 62 * mm],
        )
        header_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), _CREAM),
                    ("BOX", (0, 0), (-1, -1), 0.75, _OBSIDIAN),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(header_tbl)

        if not fl["items"]:
            story.append(Paragraph("No items modeled on this floor.", cell_style))
            story.append(Spacer(1, 4 * mm))
            continue

        item_rows: list[list[Any]] = [
            ["Item Name", "Category", "Size (m)", "Offset", "Cov %", "Status", "Verification Note"]
        ]
        item_styles: list[tuple[Any, ...]] = [
            ("BACKGROUND", (0, 0), (-1, 0), _OBSIDIAN),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 7.5),
            ("GRID", (0, 0), (-1, -1), 0.4, _BORDER),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, _ALT_ROW]),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]

        for row_idx, item in enumerate(fl["items"], start=1):
            verdict = item["status"]
            off_txt = f"{item['offset_mm']:.1f} mm" if item["offset_mm"] is not None else "-"
            cov_txt = f"{item['coverage_pct']}%" if item["coverage_pct"] is not None else "-"
            cat_txt = "Furniture (Interior)" if item["category"] == "Furniture" else item["category"]
            note_txt = str(item["note"] or "")
            if item.get("signed_off_by"):
                stamp = item.get("signed_off_at") or ""
                note_txt = f"{note_txt} [Sign-off: {verdict} by {item['signed_off_by']} {stamp}]".strip()
            item_rows.append(
                [
                    Paragraph(escape(item["name"]), cell_bold if item["category"] == "Furniture" else cell_style),
                    Paragraph(escape(cat_txt), cell_style),
                    item["dimensions_m"],
                    off_txt,
                    cov_txt,
                    verdict,
                    Paragraph(escape(note_txt), cell_style),
                ]
            )
            item_styles.append(("TEXTCOLOR", (5, row_idx), (5, row_idx), _status_color(verdict)))
            item_styles.append(("FONTNAME", (5, row_idx), (5, row_idx), "Helvetica-Bold"))
            if item["category"] == "Furniture":
                item_styles.append(("BACKGROUND", (0, row_idx), (1, row_idx), colors.HexColor("#FEF9E7")))

        itbl = Table(
            item_rows,
            colWidths=[42 * mm, 24 * mm, 24 * mm, 16 * mm, 12 * mm, 18 * mm, 42 * mm],
            repeatRows=1,
        )
        itbl.setStyle(TableStyle(item_styles))
        story.append(itbl)
        story.append(Spacer(1, 5 * mm))

    if defects:
        story.append(Spacer(1, 4 * mm))
        story.append(Paragraph("Recorded DefectVision Photo Annotations", styles["Heading2"]))
        def_rows = [["Title", "Type", "Severity", "Source", "Metric"]]
        for df in defects[:40]:
            def_rows.append([df.title[:36], df.defect_type, df.severity.upper(), df.source, df.metric_label or "-"])
        dft = Table(def_rows, colWidths=[60 * mm, 36 * mm, 24 * mm, 34 * mm, 24 * mm], repeatRows=1)
        dft.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), _OBSIDIAN),
                    ("TEXTCOLOR", (0, 0), (-1, 0), _GOLD),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                    ("GRID", (0, 0), (-1, -1), 0.4, _BORDER),
                ]
            )
        )
        story.append(dft)

    # BOQ Conceptual Cost Schedule (supports ₹ symbol + Unicode)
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
    rates = project.boq_rates_json or {}
    c_rate = float(rates.get("concrete_inr_m3", 7600.0) or 7600.0)
    s_rate = float(rates.get("steel_inr_tonne", 69500.0) or 69500.0)
    g_rate = float(rates.get("glazing_inr_m2", 4850.0) or 4850.0)
    f_rate = float(rates.get("finishing_inr_m2", 14500.0) or 14500.0)

    story.append(Spacer(1, 5 * mm))
    story.append(Paragraph(f"Bill of Quantities (BOQ) — {escape(conceptual_estimate_label())}", styles["Heading2"]))
    boq_rows = [
        ["Cost Item", "Quantity", "Unit Rate", "Screening Total (INR)"],
        ["RCC Concrete Mix & Pour", f"{c_m3:,.1f} m3", f"₹{c_rate:,.0f}/m3", f"₹{round(c_m3 * c_rate):,}"],
        ["Reinforcement Steel & Rebar", f"{st_t:,.1f} t", f"₹{s_rate:,.0f}/t", f"₹{round(st_t * s_rate):,}"],
        ["Facade Glazing & Openings", f"{gl_m2:,.1f} m2", f"₹{g_rate:,.0f}/m2", f"₹{round(gl_m2 * g_rate):,}"],
        ["Civil, Masonry & Finishes", f"{gfa_m2:,.1f} m2 GFA", f"₹{f_rate:,.0f}/m2", f"₹{round(gfa_m2 * f_rate):,}"],
        ["CONCEPTUAL TOTAL (±30%)", f"{b['floor_count']} Floors", f"USD ~${cost_usd:,.0f}", f"₹{cost_inr:,.0f}"],
    ]
    boq_tbl = Table(boq_rows, colWidths=[60 * mm, 36 * mm, 38 * mm, 44 * mm], repeatRows=1)
    boq_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), _OBSIDIAN),
                ("TEXTCOLOR", (0, 0), (-1, 0), _GOLD),
                ("FONTNAME", (0, 0), (-1, -1), base_font),
                ("FONTNAME", (0, 0), (-1, 0), bold_font),
                ("FONTNAME", (0, -1), (-1, -1), bold_font),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.45, _BORDER),
                ("ROWBACKGROUNDS", (0, 1), (-1, -2), [colors.white, _ALT_ROW]),
                ("BACKGROUND", (0, -1), (-1, -1), _CREAM),
            ]
        )
    )
    story.append(boq_tbl)
    story.append(Spacer(1, 4 * mm))
    story.append(
        Paragraph(
            f"<b>AI Summary &amp; Engineer Sign-Off Block:</b> Reviewed by {escape(reviewer_name)} on {now_str}. "
            f"Overall Verdict: {escape(overall_decision)} ({verdict_counts['Verified']} Verified, "
            f"{verdict_counts['Flagged']} Flagged, {verdict_counts['Pending']} Pending). "
            f"Signature: ______________________  |  License No.: ______________",
            styles["Normal"],
        )
    )

    doc.build(story)
    return {
        "counts": counts,
        "verdict_counts": verdict_counts,
        "building_details": b,
        "floors": [
            {
                "floor_code": fl["floor_code"],
                "floor_label": fl["floor_label"],
                "total_items": fl["total_items"],
                "furniture_count": fl["furniture_count"],
                "verified_count": fl["verified_count"],
                "flagged_count": fl["flagged_count"],
                "pending_count": fl["pending_count"],
                "status": fl["status"],
            }
            for fl in floor_reports
        ],
        "element_count": len(elements),
        "defect_count": len(defects),
        "estimated_cost_inr": cost_inr,
    }


def _render_annotated_photo_bytes(raw_photo: bytes, defects: list[Defect]) -> BytesIO | None:
    """Render defect boxes & numbered labels onto site photo bytes for the Site Inspection PDF."""
    try:
        with Image.open(BytesIO(raw_photo)) as img:
            rgb = img.convert("RGB")
            w, h = rgb.size
            draw = ImageDraw.Draw(rgb)
            sev_hex = {
                "critical": (220, 38, 38),
                "minor": (217, 119, 6),
                "missing": (126, 34, 206),
                "uncertain": (71, 85, 105),
            }
            for idx, df in enumerate(defects[:12], start=1):
                x1 = int((df.bbox_x_pct / 100.0) * w)
                y1 = int((df.bbox_y_pct / 100.0) * h)
                x2 = int(min(w - 1, x1 + max(12, (df.bbox_w_pct / 100.0) * w)))
                y2 = int(min(h - 1, y1 + max(12, (df.bbox_h_pct / 100.0) * h)))
                color = sev_hex.get(df.severity, (217, 119, 6))
                draw.rectangle([x1, y1, x2, y2], outline=color, width=max(2, w // 220))
                tag_w = max(24, w // 36)
                draw.rectangle([x1, max(0, y1 - tag_w), min(w, x1 + tag_w), y1 + 2], fill=color)
                draw.text((x1 + 4, max(1, y1 - tag_w + 3)), f"#{idx}", fill=(255, 255, 255))
            out = BytesIO()
            rgb.save(out, format="PNG")
            out.seek(0)
            return out
    except Exception:
        return None


def build_site_inspection_pdf(
    out_path: Path,
    *,
    project: Project,
    levels: list[Level],
    elements: list[Element],
    deviations: list[Deviation],
    reviews: list[Review],
    defects: list[Defect],
    photos: list[Photo],
    photo_bytes_map: dict[str, bytes],
    latest_run: AlignmentRun | None,
    reviewer_name: str,
    snapshots_b64: list[str],
    design: BuildDesign | None = None,
    settings_row: Setting | None = None,
    db: Session | None = None,
) -> dict[str, Any]:
    """Generate a dedicated Site & Defect Inspection PDF with annotated photos, BOQ, AI notes, and sign-off."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(out_path),
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"BuildGuard Site Inspection — {project.name}",
    )
    styles = getSampleStyleSheet()
    base_font, bold_font = _resolve_unicode_fonts()
    for style_key in ("Normal", "Title", "Heading1", "Heading2", "Heading3"):
        styles[style_key].fontName = bold_font if style_key != "Normal" else base_font
    cell_style = ParagraphStyle(
        "SiteCell",
        parent=styles["Normal"],
        fontName=base_font,
        fontSize=7.5,
        leading=9.5,
        textColor=colors.HexColor("#171715"),
    )

    inspection = inspect_project_floors(
        db,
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
    now_str = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")

    story: list[Any] = [
        Paragraph("BuildGuard AI — Site & Field Defect Inspection Report", styles["Title"]),
        Paragraph(
            f"<b>Site Project:</b> {escape(project.name)} | <b>Location:</b> {escape(project.location or 'N/A')} | "
            f"<b>Inspector:</b> {escape(reviewer_name)} | <b>Date:</b> {now_str}",
            styles["Normal"],
        ),
        Spacer(1, 2 * mm),
    ]
    if bool(project.is_sample or project.is_demo):
        story.append(
            Paragraph(
                "<b><font color='#B91C1C'>SAMPLE DATA, NOT A REAL MEASUREMENT</font></b>",
                styles["Normal"],
            )
        )
        story.append(Spacer(1, 2 * mm))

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

    kpi_rows = [
        ["Field KPI", "Observed Value", "Field KPI", "Observed Value"],
        [
            "Building Envelope",
            f"{b['plot_width_m']}m x {b['plot_depth_m']}m ({b['floor_count']}F)",
            "Screening Estimate",
            f"₹{cost_inr:,.0f} (~${cost_usd:,.0f})",
        ],
        [
            "Material Summary",
            f"{c_m3} m3 Concrete · {st_t} t Steel",
            "Scan Deviation Match",
            f"{counts['match']} Match / {counts['critical']} Critical",
        ],
        [
            "Defect Candidates",
            f"{len(defects)} logged areas",
            "Engineer Sign-offs",
            f"{verdict_counts['Verified']}V · {verdict_counts['Flagged']}F · {verdict_counts['Pending']}P",
        ],
    ]
    kt = Table(kpi_rows, colWidths=[38 * mm, 51 * mm, 38 * mm, 51 * mm])
    kt.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), _OBSIDIAN),
                ("TEXTCOLOR", (0, 0), (-1, 0), _GOLD),
                ("FONTNAME", (0, 0), (-1, -1), base_font),
                ("FONTNAME", (0, 0), (-1, 0), bold_font),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.45, _BORDER),
            ]
        )
    )
    story.append(kt)
    story.append(Spacer(1, 4 * mm))

    if photos:
        story.append(Paragraph("Site Photos with Annotated Candidate Markers", styles["Heading2"]))
        for ph in photos[:3]:
            raw = photo_bytes_map.get(ph.id)
            if raw:
                ph_defs = [d for d in defects if d.photo_id == ph.id]
                annotated = _render_annotated_photo_bytes(raw, ph_defs)
                if annotated is not None:
                    story.append(
                        Paragraph(f"{escape(ph.title)} ({escape(ph.location_label or 'Site')})", styles["Heading3"])
                    )
                    story.append(RLImage(annotated, width=164 * mm, height=92 * mm, kind="proportional"))
                    story.append(Spacer(1, 3 * mm))

    for b64 in snapshots_b64[:1]:
        try:
            raw_b64 = b64.split(",", 1)[1] if "," in b64 else b64
            bio = BytesIO(base64.b64decode(raw_b64))
            story.append(Paragraph("3D Structural Model Viewport Capture", styles["Heading2"]))
            story.append(RLImage(bio, width=164 * mm, height=92 * mm, kind="proportional"))
            story.append(Spacer(1, 3 * mm))
        except Exception:
            pass

    if defects:
        story.append(Paragraph("Defect Candidate & Remediation Log", styles["Heading2"]))
        d_rows: list[list[Any]] = [["#", "Candidate", "Severity", "Status", "Assigned To", "Notes"]]
        for idx, df in enumerate(defects[:40], start=1):
            d_rows.append(
                [
                    str(idx),
                    Paragraph(escape(f"{df.title} ({df.defect_type})"), cell_style),
                    df.severity.upper(),
                    df.review_status,
                    Paragraph(escape(df.assigned_to or "Unassigned"), cell_style),
                    Paragraph(escape(df.notes or "-"), cell_style),
                ]
            )
        dtbl = Table(d_rows, colWidths=[10 * mm, 48 * mm, 22 * mm, 24 * mm, 28 * mm, 46 * mm], repeatRows=1)
        dtbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), _OBSIDIAN),
                    ("TEXTCOLOR", (0, 0), (-1, 0), _GOLD),
                    ("FONTNAME", (0, 0), (-1, -1), base_font),
                    ("FONTNAME", (0, 0), (-1, 0), bold_font),
                    ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                    ("GRID", (0, 0), (-1, -1), 0.4, _BORDER),
                ]
            )
        )
        story.append(dtbl)
        story.append(Spacer(1, 4 * mm))

    story.append(
        Paragraph(
            f"<b>Conceptual Estimate &amp; Engineering Sign-Off:</b> {escape(conceptual_estimate_label())} "
            f"(₹{cost_inr:,.0f} / ~${cost_usd:,.0f}). {escape(SURVEY_DISCLAIMER)}<br/>"
            f"<b>Inspector Sign-Off:</b> {escape(reviewer_name)} | Date: {now_str} | "
            "Approval Signature: ____________________",
            styles["Normal"],
        )
    )
    doc.build(story)
    return {
        "counts": counts,
        "verdict_counts": verdict_counts,
        "building_details": b,
        "element_count": len(elements),
        "defect_count": len(defects),
        "estimated_cost_inr": cost_inr,
    }
