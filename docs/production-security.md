# Operación segura de Appachas

## Conexiones y despliegue

1. Ejecuta las migraciones con la conexión propietaria protegida en
   `PRODUCTION_DATABASE_URL` de los entornos `production` y
   `production-maintainers` de GitHub. Guarda las credenciales de despliegue
   solo en esos entornos. La revisión 0007 crea
   `appachas_runtime` sin acceso de inicio de sesión. El SQL de mantenimiento
   de esa revisión puede ejecutarse previamente y volver a aplicarse con
   Alembic. Deja que Alembic actualice su propia versión.
2. Asigna al rol una contraseña aleatoria exclusiva mediante el gestor de
   credenciales y habilita su inicio de sesión. Usa el usuario
   `appachas_runtime.<proyecto>` del pooler para `DATABASE_URL` de producción
   en Vercel. Comprueba el proyecto, TLS y el rol antes de desplegar. El
   configurador requiere `SUPABASE_DB_PASSWORD` y `SUPABASE_RUNTIME_PASSWORD`
   diferentes. Evita contraseñas en argumentos, historial, SQL publicado o logs.
3. Comprueba que el rol solo necesita leer y modificar los datos de Appachas,
   que no tiene membresías, DDL, BYPASSRLS ni acceso a datos de otros esquemas.
   Las políticas admiten al servidor. FastAPI aplica la autorización por grupo.
   El propietario sigue ejecutando Alembic. En local, Playwright inicia la API
   con el rol restringido en una base de pruebas sin opciones adicionales.
4. Publica desde el entorno protegido de GitHub. Una nueva variable de Vercel
   solo se aplica al siguiente despliegue. Verifica ambos dominios, el monitor
   autenticado y los permisos efectivos del cliente. Retira despliegues antiguos
   que aún dependan de la credencial anterior y coordina su rotación con los
   demás consumidores y el secreto de migración antes de invalidarla.
5. Para volver atrás, restaura la versión anterior de la aplicación conservando
   las políticas y los índices. No deshabilites el rol mientras haya instancias
   que lo usen. La revisión 0008 solo guarda contadores efímeros y se puede
   revertir una vez retirado el código que los consulta.

## Red y secretos

- Exige al menos `sslmode=require` en los dos clientes. Verifica el estado
  real en [Supabase](https://supabase.com/docs/guides/platform/ssl-enforcement).
  Mantén activada la exigencia de SSL en el servidor. Un cambio cierra las
  conexiones del pooler. Verifica el cifrado en el cliente y en la misma sesión
  de PostgreSQL con `SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()`.
  La API comprueba la conexión al obtenerla del pool antes de empezar a trabajar.
  No repite una operación que ya haya comenzado.
- Vercel y los runners alojados de GitHub usan salidas dinámicas en este entorno.
  Una lista que incluya solo la IP observada en una ejecución puede causar una
  caída. Mantén documentada la excepción hasta disponer de salidas fijas para
  la función, el runner y el acceso de recuperación. Valida sus rangos IPv4 e
  IPv6 con una base de pruebas antes de restringir la red. Conserva la política
  anterior para recuperación.
- En POSIX aplica `umask 077`, comprueba el propietario con
  `stat -c '%a %U:%G %n' .env .env.local` y corrige los ficheros propios con
  `chmod 600 .env .env.local`. Ejecuta `node scripts/check-local-secrets.mjs`.
  En Windows revisa también las ACL con `icacls`. Si hubo acceso de terceros,
  rota las credenciales afectadas y elimina las copias inseguras.

## Cuotas y comprobaciones

- Protege en Vercel `POST /api/groups` y `/api/health` con 60 peticiones por
  IP y minuto. Verifica la versión activa del firewall, sin generar carga.
  El [límite regional](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)
  se complementa con la cuota compartida en PostgreSQL.
- La API limita en memoria las peticiones antes de procesar el cuerpo de negocio.
  Para creaciones válidas comparte una ventana móvil de 60 segundos entre
  instancias. Usa la [dirección de Vercel](https://vercel.com/docs/headers/request-headers)
  o la conexión directa fuera de Vercel. Agrupa IPv6 por /64 y guarda solo
  una clave HMAC truncada y horas de los intentos admitidos. Configura
  `CRON_SECRET` con alta entropía. Sin él hay un único cupo compartido.
  El cron de las 03:00 UTC borra los contadores vencidos.
- `GET /api/health` comprueba la API sin consultar PostgreSQL.
  `GET /api/internal/ready` verifica la conexión con el mismo encabezado
  `Authorization` de tipo Bearer que el cron. Nunca lo incluyas en la URL.
  El rechazo debe ser 403 sin adquirir conexión. En producción, un 200
  requiere el rol dedicado, RLS activo sobre los grupos, permiso de lectura
  y permiso para insertar contadores de la revisión 0008. Un rol equivocado
  devuelve 503 sin revelar datos. No uses el cron como sonda.
- Para alertas de operación, agrupa `rate_limited endpoint=create`,
  `rate_limited endpoint=health`, los 429 del firewall y `database_unavailable`.
  Investiga cualquier fallo consecutivo del monitor y subidas sostenidas de
  rechazos junto con conexiones activas y consumo del plan. No exportes
  direcciones, tokens, cabeceras ni cuerpos. Usa los avisos de presupuesto
  del proveedor antes de habilitar servicios de pago.
