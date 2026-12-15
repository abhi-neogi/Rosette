"""Copy Rosette's database from SQLite to Postgres (a one-time move).

    cd server
    PYTHONPATH=src uv run python -m rosette.tools.copy_to_postgres \\
        --source sqlite:///../data/rosette-for-copy.sqlite3 \\
        --target postgresql+psycopg://rosette:rosette@localhost:5432/rosette          # preview
    ... --apply                                                                         # copy

Both databases must be at the same migration, and the target must be empty. Everything is copied in one
transaction, so a failure leaves the target as it was. Files (data/blobs) are not touched.
"""

import argparse
import sys

from sqlalchemy import Engine, create_engine, func, make_url, select, text

from .. import models  # noqa: F401
from ..db import Base


def _version(engine: Engine) -> str | None:
    with engine.connect() as c:
        return c.scalar(text("SELECT version_num FROM alembic_version"))


def _counts(engine: Engine) -> dict[str, int]:
    with engine.connect() as c:
        return {t.name: c.scalar(select(func.count()).select_from(t)) for t in Base.metadata.sorted_tables}


def copy_database(source_url: str, target_url: str, apply: bool) -> dict[str, int]:
    """Copy every table in Base.metadata from source to target. Returns rows per table.
    Raise if the schema versions differ or if the target already has data. Without apply, only counts."""
    if not Base.metadata.tables:
        raise RuntimeError("No tables registered: is rosette.models imported?")
    source, target = create_engine(source_url), create_engine(target_url)
    try:
        src_v, dst_v = _version(source), _version(target)
        if src_v != dst_v:
            raise RuntimeError(f"Schema versions differ: source {src_v} target {dst_v}. Run the migrations first.")
        not_empty = {name: n for name, n in _counts(target).items() if n}
        if not_empty:
            raise RuntimeError(f"The Target already has data: {not_empty}")

        counts = _counts(source)
        if not apply:
            return counts

        with source.connect() as src, target.begin() as dst:
            for table in Base.metadata.sorted_tables:
                rows = [dict(r) for r in src.execute(table.select()).mappings()]
                if rows:
                    dst.execute(table.insert(), rows)

        after = _counts(target)
        if after != counts:
            raise RuntimeError(f"Rows counts differ after copying. Source {counts}, Target {after}")
        return counts
    finally:
        source.dispose()
        target.dispose()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", required=True, help="SQLite URL, e.g. sqlite:///../data/rosette-for-copy.sqlite3")
    ap.add_argument("--target", required=True, help="PostgreSQL URL")
    ap.add_argument("--apply", action="store_true", help="copy (without it, only show what would be copied)")
    args = ap.parse_args(argv)
    source_db = make_url(args.source).render_as_string(hide_password=True)
    target_db = make_url(args.target).render_as_string(hide_password=True)
    try:
        counts = copy_database(source_url=args.source, target_url=args.target, apply=args.apply)
    except RuntimeError as e:
        print(f"Not copied: {e}", file=sys.stderr)
        return 1

    print(f"{'Copied' if args.apply else 'Would copy'} {sum(counts.values())} rows from {source_db} into {target_db}")

    for table, count in counts.items():
        print(f"{table:<20}{count:>5}")
    if not args.apply:
        print("Nothing was written. Run again with --apply to copy.")

    return 0


if __name__ == "__main__":
    sys.exit(main())
