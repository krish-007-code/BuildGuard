from __future__ import annotations

import base64
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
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

from app.models.entities import AlignmentRun, Defect, Deviation, Element, Level, Project, Review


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
) -> dict[str, Any]:
    """Generate a multi-page engineering inspection PDF report via ReportLab."""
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
    story: list[Any] = []
    now_str = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")

    if project.is_demo:
        banner = Table(
            [["DEMO DATA — FICTIONAL PROJECT FOR ENGINEERING DEMONSTRATION"]],
            colWidths=[176 * mm],
        )
        banner.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FEF3C7")),
                    ("TEXTCOLOR", (0, 0), (-1, -1), colors.HexColor("#92400E")),
                    ("FONTNAME", (0, 0), (-1, -1), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 9),
                    ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                    ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#F59E0B")),
                ]
            )
        )
        story.append(banner)
        story.append(Spacer(1, 4 * mm))

    story.append(Paragraph("BuildGuard AI — Structural Inspection Audit Report", styles["Title"]))
    story.append(Paragraph(f"<b>Project:</b> {project.name} ({project.category})", styles["Normal"]))
    story.append(
        Paragraph(
            f"<b>Location:</b> {project.location or 'N/A'} | <b>Client:</b> {project.client or 'N/A'}",
            styles["Normal"],
        )
    )
    story.append(
        Paragraph(f"<b>Reviewer:</b> {reviewer_name} | <b>Generated:</b> {now_str}", styles["Normal"])
    )
    story.append(Spacer(1, 4 * mm))

    dev_by_el = {d.element_id: d for d in deviations}
    rev_by_el: dict[str, Review] = {}
    for r in sorted(reviews, key=lambda x: x.updated_at):
        rev_by_el[r.element_id] = r

    counts = {"match": 0, "minor": 0, "critical": 0, "missing": 0, "uncertain": 0}
    for d in deviations:
        counts[d.status] = counts.get(d.status, 0) + 1

    def _inspect_verdict(dev_row: Deviation | None, rv: Review | None) -> str:
        if rv is not None and rv.status in ("Verified", "Flagged", "Pending"):
            return rv.status
        if dev_row is None or dev_row.status == "uncertain":
            return "Pending"
        if dev_row.status in ("minor", "critical", "missing"):
            return "Flagged"
        return "Verified"

    verdict_counts = {"Verified": 0, "Flagged": 0, "Pending": 0}
    element_verdicts: dict[str, str] = {}
    for el in elements:
        v = _inspect_verdict(dev_by_el.get(el.id), rev_by_el.get(el.id))
        element_verdicts[el.id] = v
        verdict_counts[v] = verdict_counts.get(v, 0) + 1

    # Compute building footprint, height & pillar-to-pillar spacing for selected building analysis
    total_h = round(sum(float(lv.height_m) for lv in levels), 2) if levels else 0.0
    cols = [el for el in elements if el.category == "Columns"]
    span_note = "N/A"
    if len(cols) >= 2:
        lowest_y = min(c.planned_y for c in cols)
        ground_cols = [c for c in cols if abs(c.planned_y - lowest_y) < 0.8]
        dists = []
        for idx_a in range(len(ground_cols)):
            for idx_b in range(idx_a + 1, len(ground_cols)):
                ca, cb = ground_cols[idx_a], ground_cols[idx_b]
                dists.append(((ca.planned_x - cb.planned_x) ** 2 + (ca.planned_z - cb.planned_z) ** 2) ** 0.5)
        if dists:
            span_note = f"{min(dists):.2f}m .. {max(dists):.2f}m"

    rmse_txt = (
        f"{latest_run.fitness:.3f} / {latest_run.inlier_rmse_m * 1000:.1f} mm"
        if latest_run and latest_run.fitness is not None and latest_run.inlier_rmse_m is not None
        else "N/A"
    )
    summary_rows = [
        ["Metric", "Value", "Metric", "Value"],
        [
            "Levels / Height",
            f"{len(levels)}F / {total_h} m",
            "Elements / Shape",
            f"{len(elements)} / {project.footprint_shape}",
        ],
        ["Plot Footprint", f"{project.plot_width:.1f}m x {project.plot_depth:.1f}m", "Pillar Span Range", span_note],
        ["Match (<=5 mm)", str(counts["match"]), "Minor (>5..25 mm)", str(counts["minor"])],
        [
            "Critical (>25 mm)",
            str(counts["critical"]),
            "Missing / Uncertain",
            f"{counts['missing']} / {counts['uncertain']}",
        ],
        [
            "Alignment Method",
            latest_run.method if latest_run else "Not run",
            "Fitness / RMSE",
            rmse_txt,
        ],
        [
            "Inspected Verdicts",
            f"{verdict_counts['Verified']} Verified · {verdict_counts['Flagged']} Flagged",
            "Pending Review",
            f"{verdict_counts['Pending']} Pending",
        ],
    ]
    sum_tbl = Table(summary_rows, colWidths=[42 * mm, 46 * mm, 42 * mm, 46 * mm])
    sum_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#245639")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
            ]
        )
    )
    story.append(sum_tbl)
    story.append(Spacer(1, 4 * mm))

    worst_dev = max(
        (d for d in deviations if d.abs_offset_mm is not None),
        key=lambda d: d.abs_offset_mm or 0.0,
        default=None,
    )
    worst_name = next((el.name for el in elements if worst_dev and el.id == worst_dev.element_id), None)
    analysis_lines = [
        f"Selected Building: {project.name} ({project.structural_system.upper()} frame on "
        f"{project.foundation_type} foundation, {len(levels)} levels, total height {total_h} m).",
    ]
    if worst_dev and worst_name:
        analysis_lines.append(
            f"Peak deviation measured on '{worst_name}': {worst_dev.abs_offset_mm:.1f} mm ({worst_dev.status.upper()})."
        )
    else:
        analysis_lines.append("No deviation run recorded yet for this building; schedule shows planned BIM quantities.")
    if defects:
        analysis_lines.append(f"DefectVision records {len(defects)} site photo annotation(s) attached to this project.")
    story.append(Paragraph(f"<b>Building Inspection Analysis:</b> {' '.join(analysis_lines)}", styles["Normal"]))
    story.append(Spacer(1, 3 * mm))
    story.append(
        Paragraph(
            "<i>Engineering Disclaimer: BuildGuard AI flags geometric deviations and surface anomalies using "
            "user-configured tolerances. It does not replace licensed structural engineering inspection.</i>",
            styles["Normal"],
        )
    )

    # Page 2: 3D Viewport Snapshots
    story.append(PageBreak())
    story.append(Paragraph("3D Digital Twin & Deviation Heatmap Snapshots", styles["Heading1"]))
    story.append(Spacer(1, 3 * mm))

    added_snap = False
    for idx, b64 in enumerate(snapshots_b64[:4]):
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

    # Page 3: Detailed Deviation & Inspected Review Schedule (all elements)
    story.append(PageBreak())
    story.append(Paragraph("Element Deviation, Scan Noise & Inspected Review Schedule", styles["Heading1"]))
    story.append(
        Paragraph(
            f"<b>Summary across {len(elements)} elements:</b> "
            f"{verdict_counts['Verified']} Verified · "
            f"{verdict_counts['Flagged']} Flagged · "
            f"{verdict_counts['Pending']} Pending",
            styles["Normal"],
        )
    )
    story.append(Spacer(1, 3 * mm))

    dev_table_rows = [["Element", "Category", "Offset (mm)", "Noise", "Cov %", "Status", "Review"]]
    verdict_cell_styles: list[tuple[Any, ...]] = []
    for row_idx, el in enumerate(elements, start=1):
        dev_row = dev_by_el.get(el.id)
        verdict = element_verdicts.get(el.id, "Pending")
        offset_str = f"{dev_row.abs_offset_mm:.1f}" if dev_row and dev_row.abs_offset_mm is not None else "-"
        noise_str = f"{dev_row.scan_noise_mm:.2f}" if dev_row and dev_row.scan_noise_mm is not None else "-"
        cov_str = f"{round(dev_row.coverage_ratio * 100)}%" if dev_row else "-"
        dev_table_rows.append(
            [
                el.name[:28],
                el.category[:13],
                offset_str,
                noise_str,
                cov_str,
                (dev_row.status.upper() if dev_row else "UNCOMPARED"),
                verdict,
            ]
        )
        if verdict == "Verified":
            verdict_cell_styles.append(("TEXTCOLOR", (6, row_idx), (6, row_idx), colors.HexColor("#166534")))
            verdict_cell_styles.append(("FONTNAME", (6, row_idx), (6, row_idx), "Helvetica-Bold"))
        elif verdict == "Flagged":
            verdict_cell_styles.append(("TEXTCOLOR", (6, row_idx), (6, row_idx), colors.HexColor("#B91C1C")))
            verdict_cell_styles.append(("FONTNAME", (6, row_idx), (6, row_idx), "Helvetica-Bold"))
        else:
            verdict_cell_styles.append(("TEXTCOLOR", (6, row_idx), (6, row_idx), colors.HexColor("#92400E")))

    dtbl = Table(
        dev_table_rows,
        colWidths=[48 * mm, 24 * mm, 20 * mm, 18 * mm, 16 * mm, 26 * mm, 24 * mm],
        repeatRows=1,
    )
    dtbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#245639")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                *verdict_cell_styles,
            ]
        )
    )
    story.append(dtbl)

    if defects:
        story.append(Spacer(1, 6 * mm))
        story.append(Paragraph("Recorded DefectVision Photo Annotations", styles["Heading2"]))
        def_rows = [["Title", "Type", "Severity", "Source", "Metric"]]
        for df in defects[:40]:
            def_rows.append([df.title[:36], df.defect_type, df.severity.upper(), df.source, df.metric_label or "-"])
        dft = Table(def_rows, colWidths=[60 * mm, 36 * mm, 24 * mm, 32 * mm, 24 * mm], repeatRows=1)
        dft.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E293B")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                ]
            )
        )
        story.append(dft)

    doc.build(story)
    return {
        "counts": counts,
        "verdict_counts": verdict_counts,
        "element_count": len(elements),
        "defect_count": len(defects),
    }
