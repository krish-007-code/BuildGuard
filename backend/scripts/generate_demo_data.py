from app.core.config import settings
from app.services.demo_generator import generate_benchmark_building

if __name__ == "__main__":
    out_dir = settings.storage_path / "demo_benchmark"
    res = generate_benchmark_building(out_dir)
    print(f"Generated IFC: {res.ifc_path}")
    print(f"Generated PLY: {res.ply_path}")
    for k, v in res.truth_summary.items():
        print(f"  - {k}: {v}")
