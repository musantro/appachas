"""Share the creation quota across function instances."""

from alembic import op

revision = "0008"
down_revision = "0007"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS appachas.creation_limits (
            bucket bigint PRIMARY KEY,
            hits timestamptz[] NOT NULL
        );
        ALTER TABLE appachas.creation_limits ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON appachas.creation_limits FROM PUBLIC;
        GRANT SELECT, INSERT, UPDATE, DELETE ON appachas.creation_limits TO appachas_runtime;
        DROP POLICY IF EXISTS appachas_server ON appachas.creation_limits;
        CREATE POLICY appachas_server ON appachas.creation_limits TO appachas_runtime
            USING (current_user = 'appachas_runtime')
            WITH CHECK (current_user = 'appachas_runtime');
    """)


def downgrade() -> None:
    # This table contains only temporary abuse counters, never group data.
    op.execute("DROP TABLE appachas.creation_limits")
