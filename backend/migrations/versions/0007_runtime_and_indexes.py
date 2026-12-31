"""Scope server access to the private schema and cover foreign keys."""

from pathlib import Path

from alembic import op

revision = "0007"
down_revision = "0006"


def upgrade() -> None:
    op.execute(Path(__file__).with_suffix(".sql").read_text(encoding="utf-8"))


def downgrade() -> None:
    # Older builds can use this additive schema. Removing the server policies
    # would lock out a deployment that has already switched to the runtime role.
    pass
