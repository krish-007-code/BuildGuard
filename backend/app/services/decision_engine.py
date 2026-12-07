"""Pure deterministic construction QA decision engine.

Takes typed InspectionUserContext and floor-by-floor inspection telemetry,
producing reproducible ranked decisions with explicit factor weights and reasoning.
All thresholds and weights are named constants so outcomes remain auditable.
"""

from __future__ import annotations

from typing import Any

from app.schemas.ai import DecisionFactor, InspectionUserContext, RankedDecision

# Named tolerance thresholds (mm) by strictness profile
STRICTNESS_THRESHOLDS: dict[str, tuple[float, float]] = {
    "strict": (3.0, 15.0),
    "standard": (5.0, 25.0),
    "lenient": (10.0, 35.0),
}

# Category weight multipliers per persona (higher => more urgent for that role)
PERSONA_CATEGORY_WEIGHTS: dict[str, dict[str, float]] = {
    "structural_engineer": {
        "Columns": 1.6,
        "Beams": 1.5,
        "Slabs": 1.4,
        "Rebar": 1.5,
        "Shear Walls": 1.5,
        "Stairs": 1.2,
        "Windows": 0.7,
        "Furniture": 0.5,
    },
    "interior_qa": {
        "Furniture": 1.7,
        "Windows": 1.5,
        "Doors": 1.4,
        "Stairs": 1.3,
        "Walls": 1.2,
        "Columns": 0.7,
        "Beams": 0.7,
        "Slabs": 0.8,
        "Rebar": 0.5,
    },
    "project_manager": {
        "Columns": 1.2,
        "Beams": 1.2,
        "Slabs": 1.2,
        "Furniture": 1.3,
        "Windows": 1.2,
        "Stairs": 1.1,
        "MEP Sleeves": 1.4,
    },
    "safety_auditor": {
        "Columns": 1.7,
        "Beams": 1.6,
        "Slabs": 1.6,
        "Stairs": 1.6,
        "Rebar": 1.5,
        "Furniture": 0.6,
    },
}

# Relevance boost by construction stage
STAGE_CATEGORY_BOOST: dict[str, set[str]] = {
    "foundation": {"Columns", "Rebar", "Slabs"},
    "framing": {"Columns", "Beams", "Slabs", "Shear Walls", "Rebar", "Stairs"},
    "mep_fitout": {"MEP Sleeves", "Windows", "Doors", "Walls", "Furniture"},
    "handover": {"Furniture", "Windows", "Doors", "Stairs", "Slabs"},
}

RISK_MULTIPLIERS: dict[str, dict[str, float]] = {
    "safety": {"Flagged": 1.45, "Pending": 1.10, "Verified": 0.50},
    "schedule": {"Flagged": 1.15, "Pending": 1.40, "Verified": 0.60},
    "cost": {"Flagged": 1.30, "Pending": 1.05, "Verified": 0.70},
    "balanced": {"Flagged": 1.20, "Pending": 1.15, "Verified": 0.60},
}

BASE_SEVERITY_SCORE: dict[str, float] = {
    "Flagged": 55.0,
    "Pending": 35.0,
    "Verified": 10.0,
}


def resolve_tolerances(
    context: InspectionUserContext, base_match_mm: float, base_minor_mm: float
) -> tuple[float, float]:
    """Resolve effective match/minor millimeter limits from context & project defaults."""
    prof_match, prof_minor = STRICTNESS_THRESHOLDS[context.strictness]
    # Standard inherits project settings unless custom constraints are provided
    eff_match = base_match_mm if context.strictness == "standard" else prof_match
    eff_minor = base_minor_mm if context.strictness == "standard" else prof_minor
    if context.constraints.custom_match_mm is not None:
        eff_match = context.constraints.custom_match_mm
    if context.constraints.custom_minor_mm is not None:
        eff_minor = context.constraints.custom_minor_mm
    if eff_minor < eff_match:
        eff_minor = eff_match * 2.0
    return round(eff_match, 2), round(eff_minor, 2)


def evaluate_construction_context(
    context: InspectionUserContext,
    inspection: dict[str, Any],
    *,
    base_match_mm: float = 5.0,
    base_minor_mm: float = 25.0,
) -> dict[str, Any]:
    """Pure decision engine: rank inspection actions based on user & building context."""
    eff_match, eff_minor = resolve_tolerances(context, base_match_mm, base_minor_mm)
    floor_reports: list[dict[str, Any]] = inspection.get("floor_reports", [])
    building = inspection.get("building_details", {})
    flagged_defects = int(inspection.get("flagged_defects", 0) or 0)

    cat_weights = PERSONA_CATEGORY_WEIGHTS.get(context.persona, {})
    stage_boost_cats = STAGE_CATEGORY_BOOST.get(context.site_stage, set())
    risk_mults = RISK_MULTIPLIERS.get(context.priority_risk, RISK_MULTIPLIERS["balanced"])

    guardrail_notes: list[str] = []
    # Detect conflicting context cleanly without failing
    if context.priority_risk == "safety" and context.strictness == "lenient":
        guardrail_notes.append(
            "Conflict guardrail: 'safety' risk priority paired with 'lenient' tolerance; "
            "critical structural checks retain safety escalation."
        )
    if context.site_location:
        guardrail_notes.append(f"Site context applied: {context.site_location} ({context.weather_note}).")

    total_items = int(building.get("total_elements", 0) or 0)
    if total_items == 0:
        empty_decision = RankedDecision(
            rank=1,
            code="EMPTY_MODEL",
            title="Construct or upload building elements before inspection",
            target=str(building.get("building_name", "Selected Project")),
            verdict="Pending",
            score=95.0,
            why=(
                f"No structural or furniture components exist yet under {context.persona.replace('_', ' ')} "
                f"context at stage '{context.site_stage}'."
            ),
            next_action="Open Build AI to construct floors (L1, L2...) with furniture or upload an .ifc file.",
            factors=[
                DecisionFactor(factor="Missing BIM elements", weight=1.0, impact="0 modeled items on floors"),
            ],
        )
        return {
            "effective_tolerances": {"match_mm": eff_match, "minor_mm": eff_minor},
            "guardrail_notes": guardrail_notes,
            "context_summary": _format_context_summary(context, eff_match, eff_minor),
            "ranked_decisions": [empty_decision.model_dump()],
        }

    candidates: list[dict[str, Any]] = []
    min_cov = float(context.constraints.min_coverage_pct)

    for fl in floor_reports:
        fl_code = str(fl.get("floor_code", "L1"))
        fl_label = str(fl.get("floor_label", fl_code))
        for item in fl.get("items", []):
            cat = str(item.get("category", "Columns"))
            base_status = str(item.get("status", "Pending"))
            off_mm = item.get("offset_mm")
            cov_pct = item.get("coverage_pct")

            # Re-evaluate tolerance dynamically under strict/lenient constraints
            eff_status = base_status
            reason_extra = str(item.get("note", ""))
            if item.get("source") != "Engineer":
                if off_mm is not None and off_mm > eff_match:
                    eff_status = "Flagged"
                    severity_tag = "CRITICAL" if off_mm > eff_minor else "MINOR"
                    reason_extra = (
                        f"{severity_tag} offset {off_mm:.1f} mm exceeds {context.strictness} "
                        f"limit ({eff_match:.1f} mm)."
                    )
                elif cov_pct is not None and cov_pct < min_cov and eff_status == "Verified":
                    eff_status = "Pending"
                    reason_extra = f"Scan coverage {cov_pct}% below required {min_cov:.0f}% threshold."
                elif eff_status == "Pending" and not context.constraints.escalate_pending and cat == "Windows":
                    reason_extra = f"{reason_extra} (pending escalation muted by constraint)."

            cat_w = cat_weights.get(cat, 1.0)
            stage_w = 1.25 if cat in stage_boost_cats else 0.90
            risk_w = risk_mults.get(eff_status, 1.0)
            off_bonus = min(30.0, float(off_mm or 0.0) * 0.65)
            furn_bonus = 10.0 if (context.persona == "interior_qa" and cat == "Furniture") else 0.0

            raw_score = (BASE_SEVERITY_SCORE.get(eff_status, 25.0) + off_bonus + furn_bonus) * cat_w * stage_w * risk_w
            if eff_status == "Pending" and not context.constraints.escalate_pending:
                raw_score *= 0.65
            score = round(min(100.0, max(5.0, raw_score)), 1)

            if eff_status == "Flagged":
                action = f"Rectify or inspect {item['name']} on {fl_code} before advancing {context.site_stage}."
            elif eff_status == "Pending":
                action = f"Capture scan / visually verify {item['name']} on {fl_code}."
            else:
                off_val = off_mm if off_mm is not None else 0.0
                action = f"Sign off {item['name']} on {fl_code} ({off_val:.1f} mm offset)."

            factors = [
                DecisionFactor(
                    factor=f"Persona weight ({context.persona.replace('_', ' ')})",
                    weight=round(cat_w, 2),
                    impact=f"Category '{cat}' prioritized for {context.persona.replace('_', ' ')}",
                ),
                DecisionFactor(
                    factor=f"Stage fit ({context.site_stage})",
                    weight=round(stage_w, 2),
                    impact="Matches active construction stage" if cat in stage_boost_cats else "Secondary for stage",
                ),
                DecisionFactor(
                    factor=f"Risk policy ({context.priority_risk})",
                    weight=round(risk_w, 2),
                    impact=f"{eff_status} status weighted for {context.priority_risk} priority",
                ),
            ]

            candidates.append(
                {
                    "code": f"{fl_code}_{cat.upper().replace(' ', '_')}",
                    "title": f"{fl_code}: {item['name']} ({cat})",
                    "target": fl_label,
                    "verdict": eff_status,
                    "score": score,
                    "why": reason_extra,
                    "next_action": action,
                    "factors": factors,
                }
            )

    if flagged_defects > 0:
        safety_boost = 1.25 if context.priority_risk in ("safety", "balanced") else 1.0
        candidates.append(
            {
                "code": "DEFECT_VISION_OPEN",
                "title": f"DefectVision: {flagged_defects} surface defect annotation(s) open",
                "target": str(building.get("building_name", "Selected Project")),
                "verdict": "Flagged",
                "score": round(min(100.0, 68.0 * safety_boost), 1),
                "why": f"{flagged_defects} annotated site photo defect(s) flagged during inspection.",
                "next_action": ("Open DefectVision, export annotated evidence PNG, and remediate before next stage."),
                "factors": [
                    DecisionFactor(
                        factor="Surface photo defects",
                        weight=round(safety_boost, 2),
                        impact=f"{flagged_defects} annotated issue(s)",
                    )
                ],
            }
        )

    candidates.sort(key=lambda c: (-float(c["score"]), c["title"]))
    ranked: list[dict[str, Any]] = []
    for idx, c in enumerate(candidates[:6], start=1):
        ranked.append(
            RankedDecision(
                rank=idx,
                code=c["code"],
                title=c["title"],
                target=c["target"],
                verdict=c["verdict"],
                score=c["score"],
                why=c["why"],
                next_action=c["next_action"],
                factors=c["factors"],
            ).model_dump()
        )

    return {
        "effective_tolerances": {"match_mm": eff_match, "minor_mm": eff_minor},
        "guardrail_notes": guardrail_notes,
        "context_summary": _format_context_summary(context, eff_match, eff_minor),
        "ranked_decisions": ranked,
    }


def _format_context_summary(context: InspectionUserContext, match_mm: float, minor_mm: float) -> str:
    persona = context.persona.replace("_", " ").title()
    loc = f" at {context.site_location}" if context.site_location else ""
    return (
        f"Persona: {persona} | Stage: {context.site_stage} | Risk: {context.priority_risk} | "
        f"Tolerance: {context.strictness} (<= {match_mm}mm match / <= {minor_mm}mm minor){loc}"
    )
