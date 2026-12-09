from __future__ import annotations

import argparse
import csv
import json
from dataclasses import dataclass
from pathlib import Path

import cv2

from app.services.photo_bim_service import extract_surface_defect_candidates


@dataclass
class Box:
    x: float
    y: float
    w: float
    h: float


def _iou(a: Box, b: Box) -> float:
    ax2, ay2 = a.x + a.w, a.y + a.h
    bx2, by2 = b.x + b.w, b.y + b.h
    ix1, iy1 = max(a.x, b.x), max(a.y, b.y)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    union = (a.w * a.h) + (b.w * b.h) - inter
    return inter / max(1e-9, union)


def _load_ground_truth(dataset_dir: Path) -> dict[str, list[Box]]:
    gt: dict[str, list[Box]] = {}
    json_path = dataset_dir / "labels.json"
    csv_path = dataset_dir / "labels.csv"
    if json_path.is_file():
        raw = json.loads(json_path.read_text(encoding="utf-8"))
        for fname, boxes in raw.items():
            gt[fname] = [Box(b["x_pct"], b["y_pct"], b["w_pct"], b["h_pct"]) for b in boxes]
    elif csv_path.is_file():
        with csv_path.open("r", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                fname = row["filename"].strip()
                gt.setdefault(fname, []).append(
                    Box(float(row["x_pct"]), float(row["y_pct"]), float(row["w_pct"]), float(row["h_pct"]))
                )
    return gt


def evaluate_dataset(dataset_dir: Path, out_md: Path, iou_thresh: float = 0.25) -> dict[str, object]:
    gt_map = _load_ground_truth(dataset_dir)
    img_files = sorted(p for p in dataset_dir.glob("*") if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"})

    if not gt_map or not img_files:
        report_md = (
            "# Defect Candidate Evaluation Report\n\n"
            "- **Status:** `not yet measured`\n"
            "- **Images evaluated:** `0`\n"
            "- **Precision:** `not yet measured`\n"
            "- **Recall:** `not yet measured`\n"
            "- **F1 Score:** `not yet measured`\n\n"
            "Add 50–100 labeled construction site photos with `labels.json` or `labels.csv` "
            "and re-run `python -m eval.evaluate_defects --dataset eval/dataset`.\n"
        )
        out_md.write_text(report_md, encoding="utf-8")
        return {"status": "not yet measured", "images": 0}

    tp = fp = fn = 0
    for img_path in img_files:
        gray = cv2.imread(str(img_path), cv2.IMREAD_GRAYSCALE)
        if gray is None:
            continue
        preds = [
            Box(c.bbox_x_pct, c.bbox_y_pct, c.bbox_w_pct, c.bbox_h_pct)
            for c in extract_surface_defect_candidates(gray, max_candidates=6)
        ]
        truths = list(gt_map.get(img_path.name, []))
        matched_truths: set[int] = set()
        for pred in preds:
            best_idx = -1
            best_iou = 0.0
            for idx, gt_box in enumerate(truths):
                if idx in matched_truths:
                    continue
                score = _iou(pred, gt_box)
                if score >= iou_thresh and score > best_iou:
                    best_iou = score
                    best_idx = idx
            if best_idx >= 0:
                matched_truths.add(best_idx)
                tp += 1
            else:
                fp += 1
        fn += len(truths) - len(matched_truths)

    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    f1 = (2 * precision * recall / max(1e-9, precision + recall)) if (precision + recall) > 0 else 0.0

    report_md = (
        "# Defect Candidate Evaluation Report\n\n"
        f"- **Images evaluated:** `{len(img_files)}`\n"
        f"- **True Positives / False Positives / False Negatives:** `{tp} / {fp} / {fn}`\n"
        f"- **Precision (IoU >= {iou_thresh}):** `{precision:.3f}`\n"
        f"- **Recall (IoU >= {iou_thresh}):** `{recall:.3f}`\n"
        f"- **F1 Score:** `{f1:.3f}`\n"
    )
    out_md.write_text(report_md, encoding="utf-8")
    return {"status": "measured", "images": len(img_files), "precision": precision, "recall": recall, "f1": f1}


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate OpenCV defect candidate precision/recall/F1")
    parser.add_argument("--dataset", type=Path, default=Path(__file__).parent / "dataset")
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "RESULTS.md")
    parser.add_argument("--iou", type=float, default=0.25)
    args = parser.parse_args()
    res = evaluate_dataset(args.dataset, args.output, iou_thresh=args.iou)
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
