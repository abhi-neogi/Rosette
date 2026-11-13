"""Terms a person accepted (IMSLP's disclaimer before downloading from it)

Revision ID: 0009
Revises: 0008
Create Date: 2026-11-13
"""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("terms", sa.JSON, nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.drop_column("terms")
