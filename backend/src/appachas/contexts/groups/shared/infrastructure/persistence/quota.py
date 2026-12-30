from psycopg import Connection


def reserve_creation(current: Connection, bucket: int, maximum: int) -> bool:
    # ON CONFLICT locks the bucket and rechecks the winner's array. Use the
    # database clock across instances. Rejected hits do not extend the window.
    row = current.execute(
        """
        INSERT INTO appachas.creation_limits AS quota (bucket, hits)
        VALUES (%s, ARRAY[statement_timestamp()])
        ON CONFLICT (bucket) DO UPDATE SET hits = ARRAY(
            SELECT t FROM unnest(quota.hits) AS t
            WHERE t > statement_timestamp() - interval '1 minute'
        ) || EXCLUDED.hits
        WHERE (SELECT count(*) FROM unnest(quota.hits) AS t
               WHERE t > statement_timestamp() - interval '1 minute') < %s
        RETURNING 1
        """,
        (bucket, maximum),
    ).fetchone()
    return row is not None


def expire_creation_limits(current: Connection) -> None:
    current.execute(
        """DELETE FROM appachas.creation_limits
           WHERE statement_timestamp() - interval '1 minute' >= ALL(hits)"""
    )
