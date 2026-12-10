from __future__ import annotations

import base64
from datetime import UTC, datetime
from html import escape
from io import BytesIO
from pathlib import Path
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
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
    Project,
    Review,
    Setting,
)
from app.services.floor_inspector import inspect_project_floors

_OBSIDIAN = colors.HexColor("#141513")
_GOLD = colors.HexColor("#F7CE1E")
_CREAM = colors.HexColor("#F7F5EE")
_BORDER = colors.HexColor("#D6D2C4")
_ALT_ROW = colors.HexColor("#FAF8F2")
_VERIFIED_COLOR = colors.HexColor("#166534")
_FLAGGED_COLOR = colors.HexColor("#B91C1C")
_PENDING_COLOR = colors.HexColor("#9A3412")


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
    cell_style = ParagraphStyle(
        "CellText",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=7.5,
        leading=9.5,
        textColor=colors.HexColor("#171715"),
    )
    cell_bold = ParagraphStyle(
        "CellBold",
        parent=cell_style,
        fontName="Helvetica-Bold",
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

    from app.services.photo_bim_service import SURVEY_DISCLAIMER, conceptual_estimate_label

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
    }
