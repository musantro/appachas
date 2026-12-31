-- Also safe to run as a Supabase maintenance operation before the release.
-- Leave Alembic's revision and every existing login untouched.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

CREATE INDEX IF NOT EXISTS groups_creator_member ON appachas.groups (id, creator_member_id);
CREATE INDEX IF NOT EXISTS allocations_member ON appachas.movement_allocations (group_id, member_id);
CREATE INDEX IF NOT EXISTS allocations_movement ON appachas.movement_allocations (group_id, movement_id);
CREATE INDEX IF NOT EXISTS movement_payer ON appachas.movements (group_id, payer_id);
-- The unique index on active member sessions excludes creators and revoked rows.
CREATE INDEX IF NOT EXISTS sessions_group_member ON appachas.sessions (group_id, member_id);
CREATE INDEX IF NOT EXISTS migration_member ON appachas.session_migrations (group_id, member_id);
CREATE INDEX IF NOT EXISTS migration_source ON appachas.session_migrations (source_session_hash);

DO $runtime$
DECLARE
    table_name text;
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'appachas_runtime') THEN
        CREATE ROLE appachas_runtime NOLOGIN NOINHERIT;
        COMMENT ON ROLE appachas_runtime IS 'Appachas server runtime (0007)';
    ELSIF EXISTS (
        SELECT FROM pg_roles
        WHERE rolname = 'appachas_runtime' AND (
            shobj_description(oid, 'pg_authid') IS DISTINCT FROM 'Appachas server runtime (0007)'
            OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit
            OR EXISTS (SELECT FROM pg_auth_members WHERE member = pg_roles.oid)
        )
    ) THEN
        RAISE EXCEPTION 'Refusing to reuse an unrelated or privileged runtime role';
    END IF;

    EXECUTE format('GRANT CONNECT ON DATABASE %I TO appachas_runtime', current_database());
    GRANT USAGE ON SCHEMA appachas TO appachas_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON appachas.groups, appachas.members,
        appachas.movements, appachas.session_migrations TO appachas_runtime;
    GRANT SELECT, INSERT, DELETE ON appachas.movement_allocations TO appachas_runtime;
    GRANT SELECT, INSERT, UPDATE (revoked_at) ON appachas.sessions TO appachas_runtime;

    -- FastAPI authenticates each group. Only the dedicated server role can
    -- use these policies, even if a different login inherits a table grant.
    FOREACH table_name IN ARRAY ARRAY[
        'groups', 'members', 'movements', 'movement_allocations', 'sessions', 'session_migrations'
    ] LOOP
        IF NOT EXISTS (
            SELECT FROM pg_policies WHERE schemaname = 'appachas'
            AND tablename = table_name AND policyname = 'appachas_server'
        ) THEN
            EXECUTE format(
                'CREATE POLICY appachas_server ON appachas.%I TO appachas_runtime '
                'USING (current_user = ''appachas_runtime'') WITH CHECK (current_user = ''appachas_runtime'')',
                table_name
            );
        END IF;
    END LOOP;

    -- Only the table owner runs Alembic. No row is public, even if a future
    -- permissive policy or a table grant is added accidentally.
    IF NOT EXISTS (
        SELECT FROM pg_policies WHERE schemaname = 'public'
        AND tablename = 'alembic_version' AND policyname = 'alembic_owner_only'
    ) THEN
        CREATE POLICY alembic_owner_only ON public.alembic_version
            AS RESTRICTIVE USING (false) WITH CHECK (false);
    END IF;
END
$runtime$;
