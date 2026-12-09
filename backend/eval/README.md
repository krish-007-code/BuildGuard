# Defect Candidate Evaluation Harness (`backend/eval`)

Precision, recall, and F1 are **not yet measured** against an external field benchmark until annotated real-world site images are added under `backend/eval/dataset/`. Never fabricate detection metrics.

## Dataset Layout

Place 50–100 construction surface photos in `backend/eval/dataset/` alongside either `labels.json` or `labels.csv`:

```
backend/eval/dataset/
  labels.csv          # columns: filename,x_pct,y_pct,w_pct,h_pct
  wall_001.jpg
  column_002.png
```

`labels.json` schema:
```json
{
  "wall_001.jpg": [
    { "x_pct": 14.0, "y_pct": 22.0, "w_pct": 18.0, "h_pct": 8.0 }
  ]
}
```

## Run Evaluation

```bash
cd backend
.venv/Scripts/python.exe -m eval.evaluate_defects --dataset eval/dataset --output eval/RESULTS.md
```
