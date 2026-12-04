from pathlib import Path

from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.schema import CreateIndex, CreateTable

import app.models  # noqa: F401
from app.core.database import Base


def export_schema_sql() -> None:
    out_path = Path(__file__).resolve().parents[1] / "schema.sql"
    lines: list[str] = [
        "-- BuildGuard AI Canonical Schema DDL",
        "-- Generated from SQLAlchemy metadata (compatible with SQLite & PostgreSQL)",
        "",
        "-- === SQLite DDL ===",
    ]
    sqlite_dialect = sqlite.dialect()
    for table in Base.metadata.sorted_tables:
        lines.append(str(CreateTable(table).compile(dialect=sqlite_dialect)).strip() + ";")
        for idx in table.indexes:
            lines.append(str(CreateIndex(idx).compile(dialect=sqlite_dialect)).strip() + ";")
        lines.append("")

    lines.append("-- === PostgreSQL DDL Reference ===")
    pg_dialect = postgresql.dialect()
    for table in Base.metadata.sorted_tables:
        pg_sql = str(CreateTable(table).compile(dialect=pg_dialect)).strip()
        lines.append("-- " + pg_sql.replace("\n", "\n-- ") + ";")

    out_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"Exported {len(Base.metadata.sorted_tables)} tables to {out_path}")


if __name__ == "__main__":
    export_schema_sql()
