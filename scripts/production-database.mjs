// Only the migration runner needs the owner connection.
export function productionConnections(pooler, env) {
  const { SUPABASE_PROJECT_REF: ref, SUPABASE_DB_PASSWORD: admin, SUPABASE_RUNTIME_PASSWORD: runtime } = env;
  if (!ref || !admin || !runtime || admin === runtime) {
    throw new Error('Provide separate Supabase migration and runtime credentials.');
  }
  const url = new URL(pooler);
  if (url.protocol !== 'postgresql:' || !url.hostname.endsWith('.pooler.supabase.com') ||
      url.username !== `postgres.${ref}` || url.search || url.hash) {
    throw new Error('Unexpected Supabase pooler or project.');
  }
  url.searchParams.set('sslmode', 'require');
  url.password = encodeURIComponent(admin);
  const migrationUrl = url.href;
  url.username = `appachas_runtime.${ref}`;
  url.password = encodeURIComponent(runtime);
  return { migrationUrl, runtimeUrl: url.href };
}
