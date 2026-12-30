# Mesa Clara en Appachas

Guía práctica de [DESIGN.md](../../../DESIGN.md) para APP-7 a APP-10.
La decisión sobre temas de APP-19 se documenta al final.

## Qué cambia en el primer vistazo

El lema repetido, la insignia de registro, las introducciones genéricas y
las tarjetas muy separadas desplazaban lo importante. La marca une tres
personas en una A. En escritorio, una cena de 36 € explica el reparto entre
tres con las mismas filas e importes que se ven al liquidar. En móvil se
reserva ese espacio para empezar a escribir.

Capturas a 390 × 844 con el mismo ejemplo local ficticio y sin enlaces privados.

| Pantalla | Antes | Ahora |
| --- | --- | --- |
| Alta | [El campo del nombre comenzaba a 485 px](antes-alta.png) | [Comienza a 256 px y se ve Crear grupo](alta.png) |
| Grupo | [Cabía un movimiento completo](antes-grupo.png) | [Se ven tres, el total y el saldo personal](grupo.png) |
| Liquidación | [Tres botones azules repetidos](antes-liquidacion.png) | [Se ven los tres pagos, copiar y compartir](liquidacion.png) |

### Composición y controles

- Usar Manrope para títulos y marca, Inter para el resto. Cuerpo de 14 px
  con interlineado de 21 px, campos de 16 px y etiquetas breves de 12 px.
  Alinear importes a la derecha y mantener el signo o verbo del saldo.
  Los iconos de Lucide acompañan al texto o llevan un nombre accesible.
- Hasta 767 px, usar una columna, margen y tarjetas de 16 px, filas con
  12 px de relleno y 8 px entre elementos relacionados. Hasta 380 px las
  fechas se apilan. Reservar espacio de desplazamiento para la acción fija
  y el área segura inferior. A partir de 768 px, mostrar la columna de
  saldos, usar tarjetas de 24 px y márgenes de 32 px hasta el máximo de
  1120 px de contenido.
- Usar `Button` y los componentes comunes de formulario y mensajes.
  Controles de 48 px, áreas activas de al menos 44 × 44 px y foco visible
  de 2 px con 2 px de separación. Conservar el ajuste de texto ampliado.
  Las filas de movimientos son enlaces completos.
- Una sola acción principal por tarea. Al guardar, bloquear el reenvío e
  indicar la operación. Mantener el error junto al campo o al botón y
  confirmar el éxito con texto. Separar las operaciones destructivas y
  pedir confirmación antes de cerrar.

| Contexto | Acción principal | Otras acciones |
| --- | --- | --- |
| Alta o invitación | Crear grupo o confirmar identidad | Añadir integrante, actualizar disponibilidad |
| Movimientos | Añadir movimiento | Abrir saldo, editar fila, actualizar, compartir |
| Edición | Guardar movimiento | Cambiar reparto, volver, eliminar |
| Pagos pendientes | Compartir el resumen | Copiar o registrar un pago ya realizado fuera de Appachas |
| Grupo vacío o saldado | Añadir el primer gasto o descargar CSV, respectivamente | El creador puede eliminar o cerrar |
| Opciones | Guardar grupo para quien lo creó, guardar alias para el resto | Cambiar identidad o gestionar integrantes según permisos |
| Invitaciones | Compartir el enlace de integrantes | Copiar, guardar el acceso privado por separado |

### Prioridad de mensajes

1. **Bloqueo.** Error de campo, conflicto de versión o sesión inactiva.
   Explicar qué se puede corregir y conservar lo escrito cuando proceda.
   En identidad, indicar qué plaza está ocupada y quién puede liberarla.
2. **Acción con plazo.** La API calcula la fecha de eliminación en la zona
   del grupo. En los últimos tres días se destaca antes de los movimientos
   y junto al CSV. Antes de ese umbral aparece como información secundaria.
3. **Estado.** Diferenciar «sin movimientos», «debes», «te deben» y
   «saldado». Los pagos indican quién paga, cuánto y a quién. Registrar
   un pago solo lo anota. La confirmación de guardado se anuncia en contexto.
4. **Ayuda.** Acercar las indicaciones a su campo. Mostrar el límite de
   caracteres al aproximarse a él. Mantener visible el aviso del dominio en
   los accesos y la advertencia específica del enlace privado.

## Tema aprobado para esta versión

Se mantiene la apariencia clara de Mesa Clara. La evaluación de APP-19 es
documental. No se añade selector, clase raíz, preferencia ni script de arranque.

| Alternativa | Ventaja | Coste o riesgo |
| --- | --- | --- |
| Clara fija | Misma lectura en los dos dispositivos que comparan una cuenta. Menor brillo de fondo con superficies suaves. | Puede resultar luminosa de noche. Las tarjetas siguen siendo blancas. |
| Seguir solo al sistema | Acompaña el uso nocturno sin controles ni persistencia. | Una persona no puede corregir el tema en la app. Exige una segunda paleta completa. |
| Clara, oscura y sistema | Permite elección manual y seguimiento automático. | Exige decidir dónde guardar la preferencia y probar el primer pintado, cada estado y los controles nativos dos veces. |

La hoja de estilos define fondo y texto desde el primer pintado. Cambiar
`prefers-color-scheme`, abrir otro dispositivo o bloquear o borrar Web Storage
no altera el tema. El navegador usa sus controles claros por defecto. No hay
manifest de instalación ni tema independiente para modo autónomo. Las capturas,
la impresión y la imagen de invitación conservan la lectura clara y deben ser
comprensibles aun sin fondos de color. El resumen de texto y el CSV son
independientes del tema. No hay gráficos que requieran una segunda escala.

Si el uso nocturno justifica otra apariencia, abrir una tarea para definir y
probar la paleta antes de activarla. En ese caso usar `color-scheme` para los
controles nativos, resolver la primera apariencia antes de pintar y escuchar
cambios solo en modo sistema. Guardar únicamente la opción de tema, con
fallback al sistema si el almacenamiento falla. Nunca asociarla a una sesión.

### Referencia de color

Los nombres remiten a `--color-*` en [styles.css](../../../frontend/src/app/styles.css).
Ratios de luminancia relativa sRGB, redondeados a dos decimales. Objetivo de
4,5 para texto normal y 3 para límites de controles activos y foco.

| Uso | Texto o trazo / fondo | Contraste |
| --- | --- | --- |
| Títulos, contenido y diálogos | ink / surface | 14,64 |
| Ayuda, placeholder y borde de campo | muted / surface | 6,01 |
| Principal, enlace y foco | primary / surface | 5,52 |
| Principal pulsado o con puntero | surface / primary-pressed | 7,00 |
| Secundario pulsado o con puntero | primary-pressed / primary-soft | 5,75 |
| Éxito con mensaje | secondary-text / secondary-soft | 8,24 |
| Error y acción destructiva al pulsar | error-text / error-soft | 8,72 |
| Confirmación destructiva | surface / error | 4,97 |
| Aviso con fecha y texto | ink / surface, franja tertiary decorativa | 14,64 |
| Solo botón inactivo | muted / outline-variant | 4,15 |

Los separadores claros son decorativos. El estado de una opción, un pago o un
error siempre se explica con texto. El botón inactivo no contiene la única
explicación de un bloqueo.

### Verificación

- [Playwright](../../../e2e/tests/mobile.spec.ts) recorre alta, grupo, movimiento,
  liquidación, opciones e invitaciones en Chromium y WebKit. Combina 320 y
  1280 px con sistema oscuro, 390 y 768 px con sistema claro, cambia la
  preferencia en vivo y bloquea ambos almacenes. Comprueba el fondo claro,
  una acción principal, áreas táctiles y ausencia de desbordamiento.
- Otras pruebas cubren teclado, foco, axe, ampliación de texto al 200 %,
  validación contextual, estados sin datos, pagos, integrantes y caducidad.
- Queda la comprobación manual de Safari en iPhone físico, incluido teclado
  de fechas, reapertura desde mensajería y vista añadida a la pantalla de
  inicio. WebKit automatizado no reproduce todo el sistema operativo.
