# Acceso, sesiones y cookies

Este documento fija el contrato de acceso del MVP. `MVP.md` define el
comportamiento de producto y [`code-architecture.md`](code-architecture.md)
define los límites técnicos; este documento resuelve cómo se transportan las
credenciales entre ambos.

## Decisión normativa

Appachas no usa cookies de seguimiento, analítica, publicidad ni servicios de
terceros. Sí puede usar una cookie propia de sesión, necesaria para mantener la
identidad reclamada sin volver a exponer el enlace secreto en cada petición.

La sesión se representa mediante un identificador opaco, aleatorio y de alta
entropía. No es un JWT ni contiene nombres, alias, permisos ni datos del grupo.
La base de datos guarda únicamente el hash de ese identificador.

## Dos enlaces secretos

- El enlace de integrantes permite consultar los metadatos y reclamar una
  identidad.
- El enlace de creador permite iniciar una sesión con permisos de creador y
  reclama automáticamente la identidad creadora.
- Ambos enlaces son credenciales iniciales. No se reutilizan como credencial de
  las operaciones posteriores a la sesión.
- Los tokens de enlace se generan aleatoriamente, no se almacenan en claro y no
  aparecen en logs, analítica, mensajes de error ni respuestas innecesarias.
- Tras canjear un enlace, el frontend elimina el token de la barra de
  navegación mediante reemplazo de historial. El backend nunca lo devuelve en
  el cuerpo de una respuesta de sesión.

### Dirección de las invitaciones

Las rutas de entrada son `https://appachas.es/grupo/entrar#…` y
`https://appachas.es/grupo/privado#…`. «Privado» anticipa que el enlace debe
guardarse sin anunciar una operación administrativa. El servidor genera ambas
URL desde el dominio fijo. Una vista previa no puede crear grupos en producción.
El navegador usa la misma regla. La excepción de desarrollo se limita a
servidores locales explícitos. `www` redirige a la misma ruta en el dominio
principal y el dominio anterior conserva el puente de migración.

| Alternativa considerada | Consecuencia |
| --- | --- |
| Nombre en la ruta | Aparece en la petición, cachés y registros. Un nombre puede identificar a alguien. |
| Descriptor junto al token en el fragmento | Evita la petición inicial, pero el nombre sigue circulando en el chat y complica la lectura de enlaces antiguos. |
| Alias aleatorio | Permite comparar palabras, aunque añade un identificador y posibles colisiones. |
| Dos rutas fijas | Comunican la finalidad sin nombres, fechas ni identificadores en la ruta. |

Se eligen las rutas fijas en ASCII. No se crean slugs, palabras reservadas,
normalizaciones Unicode ni colisiones. Renombrar el grupo no cambia el acceso.
Se conserva el token generado con 32 bytes aleatorios. Editar el camino nunca
cambia los permisos. Solo el resultado de la comprobación del token en el
servidor determina el tipo de enlace que se puede volver a mostrar. También
se admite `/g#…` y las pantallas antiguas permitidas. El cliente retira el
fragmento del historial antes del canje y conserva el secreto solo en memoria.

Si una aplicación abre solo la ruta de entrada y falta el fragmento, se
explica cómo volver al enlace completo sin consultar ningún grupo. En la
ruta privada se recuerda que ese enlace no debe compartirse. Una credencial
presente pero inválida mantiene la misma respuesta que un grupo cerrado.

La vista previa de un bot usa el mismo HTML y la misma imagen pública de
Appachas en todas las entradas. El texto enviado voluntariamente al chat sí
incluye el nombre y las fechas. Web Share recibe el enlace de integrantes en
`url`, o en una línea aparte si el dispositivo solo admite texto. El acceso
privado se descarga o se copia por separado. La advertencia pide comprobar
el dominio exacto y recuerda que Appachas nunca solicita datos de pago ni códigos.

## Cookie de sesión

La cookie de sesión:

- es `HttpOnly`, `Secure` en producción y `SameSite=Strict`;
- se limita al host que la emitió, sin atributo `Domain`, con `Path=/api`
  y una duración máxima de 366 días;
- no contiene información legible por el frontend;
- se invalida al cerrar o caducar el grupo y al liberar/cambiar la identidad
  cuando corresponda;
- se elimina al borrar los datos del sitio. En ese caso, el integrante debe
  pedir al creador que libere su identidad para volver a reclamarla, según
  [`MVP.md`](../MVP.md).

El almacenamiento local puede conservar únicamente la referencia de UX
necesaria para recordar el grupo y la identidad elegida. No debe guardar el
token del enlace ni la credencial de sesión.

### Recuperación y dispositivos

Se mantiene la recuperación conservadora. Cada identidad de integrante
admite una sesión activa. Cambiar de identidad o liberarla revoca la anterior.
La persona creadora puede abrir su enlace privado en varios dispositivos.
Ni el enlace común ni el tiempo transcurrido prueban quién controla un nombre.
Por eso el servidor mantiene la reserva cuando se borra una cookie.

Ante `identity_required`, el servidor solo distingue entre la ausencia de cookie
y una cookie que ya no acredita una sesión. El cliente no puede determinar la
causa exacta. Hay que volver al navegador original o pedir al creador que use
«Liberar identidad» en Opciones. Después se puede actualizar la lista de
integrantes desde la misma invitación. El enlace común nunca recupera una
identidad ocupada por sí solo.

`e2e/tests/session-recovery.spec.ts` usa perfiles persistentes aislados de WebKit
y Chromium. Comprueba reapertura, eliminación de cookies, liberación y revocación.
El puerto de WebKit para Windows puede indicar `None` aun con una cabecera
`SameSite=Strict`. Se comprueba la cabecera recibida y la API rechaza peticiones
de grupo con `Sec-Fetch-Site: cross-site`.

### Prueba de recuperación en Android

Con tres integrantes, reservar el segundo nombre en otro perfil. Al abrir la
invitación, la ayuda debe estar antes de la lista, aunque quede un nombre libre.
Tras liberar el segundo nombre y pulsar «Actualizar integrantes», el foco vuelve
a la lista. Ninguna identidad queda seleccionada. Confirmar exige elegir una.
La prueba móvil de `e2e/tests/session-recovery.spec.ts` cubre esta secuencia.

En un Pixel 7 virtual con Android 16 y Chrome 133.0.6943.137 se probó la
compilación de producción con HTTPS y grupos sintéticos locales. Cada intento
empezó con un grupo nuevo. Se midió desde la confirmación de la identidad
hasta la detención forzada de Chrome. Se alternó el orden de los casos.

| Estado al detener Chrome | Demora | Reaperturas con la misma identidad |
| --- | ---: | ---: |
| En primer plano | 2,5 s | 0 de 3 |
| Tras volver a Inicio | 2,5 s | 3 de 3 |
| En primer plano | 35,5 s | 3 de 3 |

En los tres fallos faltaba la cookie. La API respondió 403 y la identidad
siguió reservada. En los otros seis casos respondió 200. La [persistencia
por lotes de Chromium](https://github.com/chromium/chromium/blob/133.0.6943.137/net/extras/sqlite/sqlite_persistent_cookie_store.cc#L335-L341)
es una explicación posible. Estos resultados no establecen un tiempo de espera
seguro ni explican por sí solos el caso de Safari.

El menú de compartir de Android recibió la URL de integrante y la advertencia
del dominio. Se comprobó que el acceso privado estaba ausente y se canceló
sin enviar el mensaje. Se verificaron también `www`, `/g`, el origen anterior
y los permisos tras cambiar el camino de la URL.

### Safari y vistas previas de Apple

Se probó el mismo flujo con [Safari 18.6 en un iPhone 16](https://github.com/musantro/appachas/actions/runs/52986386130/job/164057885502)
y [Safari 26.5 en un iPhone 17](https://github.com/musantro/appachas/actions/runs/52984145661/job/164050341685)
de Xcode Simulator. Cada prueba usó HTTPS local, un perfil nuevo, PostgreSQL
y un grupo de tres personas. Se abrió la invitación desde otro origen.

- La ayuda apareció antes de la lista. Tras liberar el nombre, la persona
  pudo actualizar, elegirlo y confirmar.
- La identidad se conservó tras reiniciar Safari y el simulador. También
  funcionó la ruta anterior. Cambiar solo el camino de una invitación a
  la ruta privada mantuvo el rol de integrante.
- Un enlace privado incompleto no consultó la API. Tras la revocación del
  acceso, la cookie anterior dejó de identificar a la persona. Solo el
  enlace privado válido abrió el grupo como creador.

[Link Presentation de Apple](https://developer.apple.com/documentation/linkpresentation/lpmetadataprovider)
obtuvo el título genérico de Appachas, su dominio y la imagen en las
tres rutas públicas de producción. No se usaron enlaces de grupos reales.
La vista dentro de cada aplicación de mensajería requiere otra comprobación.

### Pruebas pendientes en dispositivos

Queda por comprobar la persistencia temporal en iPhone físico. Repetir en
Safari normal y privado, en el navegador de la app de mensajería y en la
pantalla de inicio. Probar reapertura inmediata, a 24 horas y tras varios días
en el dominio principal, www y el puente anterior. Registrar solo versión,
host, estado HTTP y presencia y atributos de la cookie. Nunca guardar su valor
ni las URLs completas. Revisar también la tarjeta genérica en WhatsApp,
Telegram e iMessage sin enviar enlaces reales de usuarios.

## Flujo de canje

1. El navegador abre un enlace de integrantes o de creador.
2. El frontend usa el token solo para solicitar metadatos o iniciar la sesión
   correspondiente.
3. El backend valida el hash del token y, en una transacción, crea o recupera
   la sesión permitida.
4. El backend establece la cookie `HttpOnly` y devuelve solo el estado necesario
   para la pantalla.
5. Las peticiones posteriores usan la cookie y no incluyen tokens secretos en
   la ruta, la query string ni el cuerpo.

Las reclamaciones simultáneas siguen devolviendo `409 Conflict`. La cookie no
elimina la reclamación server-side ni permite que dos sesiones ocupen la misma
identidad.

## API de acceso

El token solo se envía en el encabezado Authorization de tipo Bearer durante el canje.

```text
GET  /api/group/metadata
POST /api/group/claims
POST /api/group/session
```

Después del canje, las rutas usan la cookie y la referencia de grupo en
`X-Appachas-Group`.

```text
GET    /api/group
POST   /api/group/claims
POST   /api/group/movements
PUT    /api/group/movements/{id}
DELETE /api/group/movements/{id}
GET    /api/group/settlement
PUT    /api/group
POST   /api/group/members
PUT    /api/group/members/{id}
POST   /api/group/members/{id}/release
DELETE /api/group/members/{id}
DELETE /api/group
```

Los endpoints de administración comprueban en la sesión que el actor es el
creador. Una sesión de integrante no puede convertirse en sesión de creador.
Los grupos inválidos, cerrados o caducados responden `404` sin distinguir la
causa.

## Protección de peticiones

### Cambio de dominio

Los enlaces antiguos de `appachas.vercel.app` llevan a `appachas.es` sin
compartir cookies entre dominios. El navegador comprueba primero la sesión del
destino y la conserva si existe. Si no existe, realiza cuatro peticiones POST
a `/api/group/migration/{start,authorize,redeem,confirm}` usando únicamente
cookies y el UUID público del grupo, nunca el enlace como prueba de identidad.

El destino inicia una solicitud ligada a una cookie HttpOnly de ese navegador;
el origen autoriza con su sesión vigente y entrega un código aleatorio de un
solo uso. Ambos caducan a los dos minutos. El canje requiere código y cookie de
vinculación, e instala la cookie de sesión de destino todavía inactiva. La
confirmación debe presentar esa cookie antes de activar la sesión y revocar
atómicamente la del origen. Así, una interrupción antes de confirmar no revoca
la sesión original, y perder la respuesta de confirmación no pierde la cookie
ya recibida. Se conservan integrante y permisos, sin reclamar identidades de
nuevo ni revocar otras sesiones independientes del creador.

Cada fase valida exactamente el origen y host configurados. No se admiten
destinos arbitrarios, códigos en la query, sustitución de sesiones activas del
destino ni canjes desde otro navegador. La base de datos almacena solo hashes
de credenciales. Los fragmentos transitorios se eliminan mediante reemplazo de
historial y no se guardan en WebStorage ni `history.state`.

Una visita posterior a un enlace antiguo usa directamente la sesión del
destino. La transferencia es independiente por grupo y no recupera cookies
borradas: una cookie original ya revocada no permite reconstruir una sesión
de destino perdida. Se mantiene el procedimiento normal de recuperación.

### Reglas generales

- Las operaciones que cambian estado validan `Origin` o `Referer` según la
  política de mismo origen documentada en la arquitectura.
- El servidor envía una política `Referrer-Policy` que evita reenviar enlaces
  secretos a otros orígenes.
- No se cargan scripts de analítica ni recursos de terceros que puedan recibir
  URLs, cookies o datos de movimientos.
- Los errores, logs y métricas técnicas no contienen tokens completos, cookies,
  nombres, alias, conceptos ni importes.

La cookie propia de sesión es una credencial técnica de funcionamiento; no
constituye una cuenta, un registro de usuario ni telemetría de producto.
