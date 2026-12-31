from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from secrets import randbits
from threading import Barrier

import psycopg
import pytest

from appachas.contexts.groups.shared.infrastructure.persistence.quota import (
    expire_creation_limits,
    reserve_creation,
)
from appachas.contexts.groups.shared.infrastructure.persistence.repository import (
    PostgresUnitOfWork,
    production_ready,
)
from appachas.infrastructure.bootstrap.container import Container
from tests.integration.contexts.groups.shared.test_postgres import database as database
from tests.integration.contexts.groups.shared.test_postgres import (
    persisted_group as persisted_group,
)

pytestmark = pytest.mark.integration


def test_pool_replaces_a_disconnected_idle_session_before_the_next_query(database):
    _, admin = database
    with Container().pool() as pool:
        with pool.connection() as first:
            pid = first.info.backend_pid
        # Simulate the pooler dropping this test's idle connection during a TLS change.
        stop = admin.execute("SELECT pg_terminate_backend(%s, 5000) AS stopped", (pid,))
        assert stop.fetchone()["stopped"]
        with pool.connection() as current:
            assert current.execute("SELECT 1").fetchone() == (1,)
            assert current.info.backend_pid != pid


def test_two_instances_and_cold_start_share_a_rolling_quota(database):
    url, admin = database
    bucket = randbits(62)
    gate = Barrier(2, timeout=10)

    def attempt(_):
        with psycopg.connect(url, autocommit=True) as instance:
            instance.execute("SET ROLE appachas_runtime")
            gate.wait()
            return reserve_creation(instance, bucket, 1)

    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            assert sorted(executor.map(attempt, range(2))) == [False, True]
        with psycopg.connect(url, autocommit=True) as restarted:
            restarted.execute("SET ROLE appachas_runtime")
            assert not reserve_creation(restarted, bucket, 1)
            assert reserve_creation(restarted, bucket + 1, 1)
            restarted.execute(
                """UPDATE appachas.creation_limits SET hits=ARRAY[now() - interval '61 seconds']
                   WHERE bucket IN (%s, %s)""",
                (bucket, bucket + 1),
            )
            assert reserve_creation(restarted, bucket, 1)
            expire_creation_limits(restarted)
            assert not reserve_creation(restarted, bucket, 1)
            assert (
                restarted.execute(
                    "SELECT 1 FROM appachas.creation_limits WHERE bucket=%s", (bucket + 1,)
                ).fetchone()
                is None
            )
    finally:
        admin.execute(
            "DELETE FROM appachas.creation_limits WHERE bucket IN (%s,%s)", (bucket, bucket + 1)
        )


def test_production_probe_checks_the_active_role_and_quota_table(database):
    _, connection = database
    assert not production_ready(connection)
    with connection.transaction():
        connection.execute("SET LOCAL ROLE appachas_runtime")
        assert production_ready(connection)


def test_runtime_can_read_and_edit_a_group_but_cannot_manage_the_database(persisted_group):
    _, connection, group, *_ = persisted_group
    with connection.transaction():
        connection.execute("SET LOCAL ROLE appachas_runtime")
        role = connection.execute(
            """SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,
                      rolinherit, has_schema_privilege('appachas', 'CREATE') AS ddl,
                      has_schema_privilege('public', 'CREATE') AS public_ddl,
                      has_table_privilege('public.alembic_version', 'SELECT') AS metadata,
                      has_table_privilege('appachas.sessions', 'DELETE') AS delete_sessions,
                      has_column_privilege('appachas.sessions', 'role', 'UPDATE') AS change_role,
                      has_table_privilege('appachas.movement_allocations','UPDATE') AS edit_shares
               FROM pg_roles WHERE rolname=current_user"""
        ).fetchone()
        assert role and not any(role.values())
        with PostgresUnitOfWork(connection) as uow:
            loaded = uow.repository.get_by_id(group.id, lock=True)
            assert loaded == group
            uow.repository.save_group(group)
        with pytest.raises(psycopg.errors.InsufficientPrivilege), connection.transaction():
            connection.execute("SELECT version_num FROM public.alembic_version")


def test_maintenance_sql_replays_safely_and_covers_all_foreign_keys(database):
    _, connection = database
    migration = Path(__file__).parents[5] / "migrations/versions/0007_runtime_and_indexes.sql"
    with connection.transaction(force_rollback=True):
        connection.execute(migration.read_text(encoding="utf-8"))
        missing = connection.execute(
            """SELECT conname FROM pg_constraint c
               WHERE contype='f' AND connamespace='appachas'::regnamespace
               AND NOT EXISTS (
                   SELECT FROM pg_index i WHERE i.indrelid=c.conrelid
                   AND i.indisvalid AND i.indpred IS NULL
                   AND (i.indkey::smallint[])[0:cardinality(c.conkey)-1] @> c.conkey
               )"""
        ).fetchall()
        assert missing == []
        public_grants = connection.execute(
            """SELECT c.relname FROM pg_class c
               CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
               LEFT JOIN pg_roles r ON a.grantee=r.oid
               WHERE c.relnamespace='appachas'::regnamespace AND c.relkind='r'
               AND (NOT c.relrowsecurity OR a.grantee=0 OR
                    r.rolname IN ('anon','authenticated','service_role','authenticator'))"""
        ).fetchall()
        assert public_grants == []
