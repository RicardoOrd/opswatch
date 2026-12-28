# Catálogo de endpoints `/api/v1`

Estado: diseño inicial · Última revisión: 2026-12-28 · Convenciones: [api-guidelines.md](api-guidelines.md) · Permisos: [authorization-model.md](../security/authorization-model.md)

**Existen `POST /api/v1/auth/register` (OW-012), `POST /api/v1/auth/login` y `GET /api/v1/me` (OW-013), y `POST /api/v1/auth/refresh` y `POST /api/v1/auth/logout` (OW-014), con rate limiting desde OW-015, `POST /api/v1/auth/verify-email` y `POST /api/v1/auth/verify-email/resend` (OW-037, que cambia el registro: ver abajo), `POST /api/v1/auth/password-reset` y `POST /api/v1/auth/password-reset/confirm` (OW-047), `PATCH /api/v1/me` y `POST /api/v1/me/password` (OW-045), los cinco endpoints de organizaciones (OW-016), los tres de miembros (OW-017; el cuarto, el alta por email, se retiró en OW-038), los seis de invitaciones (OW-038), los cinco de proyectos (OW-019) y, en los canales de notificación, `POST /api/v1/notification-recipients/confirm` y `POST /api/v1/notification-channels/{channelId}/recipients/resend` (OW-046, que cambia la forma de `email.recipients`: ver abajo), y el audit log, `GET /api/v1/organizations/{orgId}/audit-log` (OW-040). El resto está planificado.** La columna "Fase" indica cuándo se implementa cada uno. Los errores comunes a todos los endpoints autenticados (`401`, `404` a quien no es miembro, `429` y `500`) no se repiten en cada tabla. El `429` común viene del límite general de 300 peticiones por minuto y usuario (OW-041, [seguridad §8](../security/security-architecture.md#8-rate-limiting)), que se suma a los de cada endpoint.

## Autenticación (`identity`)

| Método | Ruta | Autenticación | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `POST` | `/api/v1/auth/register` | Pública | `202` sin cuerpo ni `Location`, exista o no el email (no inicia sesión). **Cambio incompatible con la v0.4.0** (`201` o `409`) | `400` (formato, `password-policy`, `common-password`), `403 registration-closed` (el operador cerró el registro: OW-061, ver abajo), `429 rate-limited` (más de 5 por hora desde una IP). Ya no hay `409` | 1 |
| `POST` | `/api/v1/auth/login` | Pública | `200` y cookie de refresh | `400`, `401 invalid-credentials` (el mismo cuerpo exista o no el email, con contraseña incorrecta o cuenta deshabilitada), `403 email-not-verified` (contraseña correcta de una cuenta activa cuyo email no está verificado: sin tokens ni cookie), `429 rate-limited` (más de 10 por minuto desde una IP o más de 5 contra un email) | 1 |
| `POST` | `/api/v1/auth/verify-email` | Pública | `204` (también si la cuenta ya estaba verificada) | `400 validation-error` (falta `token`), `400 invalid-token` (token usado, caducado, sustituido por otro, mal formado o de otro propósito: el mismo cuerpo siempre), `429 rate-limited` (más de 10 por minuto desde una IP) | 1 |
| `POST` | `/api/v1/auth/verify-email/resend` | Pública | `202` sin cuerpo, siempre: exista o no la cuenta, esté o no verificada | `400 validation-error` (falta `email` o no es una dirección válida), `429 rate-limited` (más de 5 por hora desde una IP o más de 3 por hora para un mismo email, desde cualquier IP) | 1 |
| `POST` | `/api/v1/auth/password-reset` | Pública | `202` sin cuerpo, siempre: exista o no la cuenta, esté o no verificada, esté o no deshabilitada | `400 validation-error` (falta `email` o no es una dirección válida), `429 rate-limited` (más de 5 por hora desde una IP o más de 3 por hora para un mismo email, desde cualquier IP) | 5 |
| `POST` | `/api/v1/auth/password-reset/confirm` | Pública | `204` (cambia la contraseña, verifica el email si no lo estaba y revoca todos los refresh tokens del usuario) | `400 validation-error` (falta `token` o `newPassword`, o esta incumple la política: `password-policy`), `400 common-password` (error de `newPassword`; el token no se gasta), `400 invalid-token` (token usado, caducado, sustituido por otro, mal formado, de otro propósito o de una cuenta deshabilitada: el mismo cuerpo siempre), `429 rate-limited` (más de 10 por minuto desde una IP) | 5 |
| `POST` | `/api/v1/auth/refresh` | Cookie | `200` y cookie nueva | `401 unauthenticated` (token ausente, desconocido, caducado, revocado o reutilizado, o cuenta deshabilitada), `403 access-denied` (`Origin` ausente o no permitido), `415` (sin `Content-Type: application/json`), `429 rate-limited` (más de 30 por minuto desde una IP) | 1 |
| `POST` | `/api/v1/auth/logout` | Cookie | `204` y cookie borrada, también sin cookie o con un token desconocido | `403 access-denied` (`Origin` ausente o no permitido), `415` | 1 |
| `GET` | `/api/v1/me` | JWT | `200` y `ETag` | `401` (token ausente, inválido o caducado) | 1 |
| `PATCH` | `/api/v1/me` | JWT | `200` con la cuenta y su `ETag` | `400` (`displayName` inválido o `null`; `email` u otra propiedad desconocida), `409`, `412` | 1 |
| `POST` | `/api/v1/me/password` | JWT | `204` (revoca todos los refresh tokens del usuario) | `400` (también con la contraseña actual incorrecta, como error `incorrect-password` de `currentPassword`), `409 concurrent-modification` (otro cambio de contraseña se adelantó), `429 rate-limited` (más de 5 intentos cada 15 minutos por usuario, desde cualquier IP) | 1 |

```jsonc
// POST /api/v1/auth/register
{ "email": "ana@example.com", "displayName": "Ana", "password": "correct horse battery" }
// 202, sin cuerpo ni Location: lo mismo con un email nuevo y con uno ya registrado. La cuenta nueva no puede iniciar sesión
// hasta verificar su email con el token que recibe

// POST /api/v1/auth/verify-email
{ "token": "ovt_…" }
// 204

// POST /api/v1/auth/verify-email/resend
{ "email": "ana@example.com" }
// 202, sin cuerpo, siempre

// POST /api/v1/auth/password-reset
{ "email": "ana@example.com" }
// 202, sin cuerpo, siempre

// POST /api/v1/auth/password-reset/confirm
{ "token": "ort_…", "newPassword": "another long passphrase" }
// 204. El refresh token anterior da 401 y el login con la contraseña vieja también

// POST /api/v1/auth/login
{ "email": "ana@example.com", "password": "correct horse battery" }
// 200, Set-Cookie: opswatch_refresh=…; Path=/api/v1/auth; Max-Age=1209600; Secure; HttpOnly; SameSite=Strict
{ "accessToken": "eyJ…", "tokenType": "Bearer", "expiresIn": 900 }

// POST /api/v1/auth/refresh, con Cookie: opswatch_refresh=…, Origin y Content-Type: application/json. El cuerpo se ignora
// 200, Set-Cookie con el token nuevo: el anterior deja de servir
{ "accessToken": "eyJ…", "tokenType": "Bearer", "expiresIn": 900 }

// POST /api/v1/auth/logout, con los mismos headers
// 204, Set-Cookie: opswatch_refresh=; Path=/api/v1/auth; Max-Age=0; …

// GET /api/v1/me
{ "id": "0192…", "email": "ana@example.com", "displayName": "Ana", "createdAt": "2026-09-28T10:00:00Z" }

// PATCH /api/v1/me
{ "displayName": "Ana García" }
// 200
{ "id": "0192…", "email": "ana@example.com", "displayName": "Ana García", "createdAt": "2026-09-28T10:00:00Z" }

// POST /api/v1/me/password
{ "currentPassword": "correct horse battery", "newPassword": "another long passphrase" }
// 204
```

Validaciones: `email` con formato válido, solo ASCII imprimible y hasta 254 caracteres, normalizado a minúsculas. `displayName` de 1 a 100 caracteres, sin caracteres de control, separadores de línea ni de formato bidireccional. `password` y `newPassword` de 12 caracteres a 72 bytes UTF-8, con el código de error `password-policy`. Una que está en la [lista de contraseñas comunes](../security/security-architecture.md#contraseñas), con cualquier combinación de mayúsculas, da el código `common-password`, y el mensaje nunca la repite. Se comprueba después de las validaciones de formato y antes que la `currentPassword`, así que nunca aparece junto a otros errores. Una `currentPassword` que no es la actual da el código `incorrect-password` en ese campo. Los espacios alrededor del email y del nombre se quitan; los de la contraseña, no.

- **El registro no revela si un email tiene cuenta** ([T-06](../security/threat-model.md)). Responde `202` sin cuerpo ni `Location` y con los mismos headers para un email nuevo y para uno registrado, y los dos caminos hacen el mismo trabajo caro: calculan el bcrypt de la contraseña recibida. Queda una diferencia de milisegundos en las escrituras (la cuenta nueva y su evento frente al aviso, que no se escribe si ya hubo uno en la última hora), aceptada en T-06 y acotada por el límite del registro. Las contraseñas comunes (`common-password`) y las demás validaciones de formato se rechazan antes de mirar el email, así que dan el mismo `400` en los dos casos. El resultado le llega al dueño del email:
  - **email nuevo:** se crea la cuenta (sin verificar) y, después del commit, se envía un email con un token de verificación;
  - **email registrado:** la cuenta no se toca y su dueño recibe un aviso de que alguien intentó registrarse con su email, como mucho uno por cuenta y hora. Dos registros simultáneos con el mismo email acaban igual: `202`.
- **Registro cerrado (OW-061).** El operador lo cierra con un `UPDATE` ([runbook 7.4](../devops/runbook.md#74-emails-que-no-llegan)) y entonces `register` da `403 registration-closed`, con el mismo cuerpo para todos: `Registration is closed.` Es para **todos**, también para quien tiene una invitación y todavía no tiene cuenta; quien ya tiene cuenta entra y acepta invitaciones igual. Si falta la fila del interruptor, cuenta como cerrado. El orden de las comprobaciones importa, y es el siguiente:
  1. La validación del cuerpo (`400`, campos y formato).
  2. El límite por IP (`429`, 5 por hora): también cuenta los intentos rechazados por el `403`.
  3. **El interruptor** (`403`). No mira la contraseña ni el email: la respuesta es la misma tenga cuenta o no ese email ([T-06](../security/threat-model.md)), no manda ningún correo y no gasta bcrypt.
  4. La contraseña común (`400 common-password`).
  5. El email: cuenta nueva o aviso.

  Con el registro cerrado, una contraseña común da `403` y no `400`.
- **Cambio incompatible con la v0.4.0:** el registro daba `201` con la cuenta (`id`, `email`, `displayName`, `createdAt`) y `Location: /api/v1/me`, o `409 conflict`. Un cliente que lea el cuerpo o espere el `409` debe cambiar: ahora la cuenta se lee con `GET /api/v1/me` después de verificar el email e iniciar sesión.
- **Verificación.** Sin verificar el email no hay sesión: `POST /api/v1/auth/login` con la contraseña correcta da `403 email-not-verified`, y con una incorrecta el `401` de siempre (quien no conoce la contraseña no averigua que la cuenta existe). El email de verificación lleva el token (`ovt_…`, de un solo uso, caduca a las 24 h) y explica cómo usarlo con `POST /api/v1/auth/verify-email`. Con `opswatch.web.base-url` puesta añade el enlace `<base-url>/verify-email#token=<token>`: el token va en el fragmento y no llega a ningún servidor en una petición.
- `POST /api/v1/auth/verify-email/resend` pide otro email de verificación y siempre responde `202` sin cuerpo. Solo envía si la cuenta existe, está activa y su email no está verificado; el token nuevo sustituye al anterior, que da `400 invalid-token`. El tiempo de respuesta puede diferir unos milisegundos entre una cuenta que existe y una que no; los límites por IP y por email lo acotan ([T-06](../security/threat-model.md)).
- **Reset de contraseña (OW-047).** `POST /api/v1/auth/password-reset` responde siempre `202` sin cuerpo y con los mismos headers. Solo publica el evento si la cuenta existe y está `ACTIVE`, **verificada o no**: el reset es la salida de una cuenta sin verificar (alguien la registró con un email ajeno; ver las decisiones de OW-037). El email lleva el token (`ort_…`, de un solo uso, caduca a los 30 minutos, `opswatch.identity.tokens.reset-password-ttl`) y explica `POST /api/v1/auth/password-reset/confirm`; con `opswatch.web.base-url` añade el enlace `<base-url>/reset-password#token=<token>`, con el token en el fragmento. Pedir otro reset sustituye al token anterior, que da `400 invalid-token`. El tiempo de respuesta puede diferir unos milisegundos entre una cuenta activa y otra que no existe; los límites por IP y por email lo acotan ([T-06](../security/threat-model.md)).
- `POST /api/v1/auth/password-reset/confirm` valida la contraseña (política y `common-password`) **antes** de gastar el token, así que una contraseña rechazada deja el token como estaba. Un token mal formado se rechaza antes de calcular el bcrypt. Después, en una transacción: gasta el token, cambia el hash, verifica el email si no lo estaba, invalida los demás tokens de reset sin usar y revoca todas las sesiones del usuario (como `POST /api/v1/me/password`). Una cuenta deshabilitada da `400 invalid-token` y deshace el gasto del token. Los access tokens ya emitidos siguen valiendo hasta que caducan ([ADR-004](../adr/ADR-004-security-strategy.md)).
- **Aviso de contraseña cambiada.** Tras el reset y tras `POST /api/v1/me/password`, la cuenta recibe un email sin token que dice que la contraseña cambió y que se cerraron las sesiones; si no fue la persona, le indica cómo restablecerla (`POST /api/v1/auth/password-reset` o, con `opswatch.web.base-url`, `<base-url>/reset-password`, sin token). El aviso de registro con un email existente explica lo mismo para quien no puede iniciar sesión.
- El access token (RS256, 15 minutos) solo identifica al usuario: no lleva roles ni organizaciones ([ADR-004](../adr/ADR-004-security-strategy.md)). Un token rechazado da `401` con `WWW-Authenticate: Bearer error="invalid_token"`, sin decir por qué.
- Un email inexistente, una contraseña incorrecta y una cuenta deshabilitada dan el mismo `401 invalid-credentials`, y tardan lo mismo: el email inexistente se compara con un hash señuelo del mismo coste.
- El refresh token rota en cada uso. Presentar uno ya gastado revoca la sesión entera, también el token más reciente: dos pestañas que refrescan a la vez con la misma cookie cierran la sesión ([ADR-004](../adr/ADR-004-security-strategy.md)). El cliente debe serializar sus refresh.
- `refresh` y `logout` solo aceptan un `Origin` igual al del `issuer` de los JWT o a uno de `opswatch.security.cors.allowed-origins`, y solo JSON: defensa contra CSRF además de `SameSite=Strict` ([arquitectura de seguridad](../security/security-architecture.md#csrf)).
- `GET /api/v1/me` no incluye las organizaciones del usuario: `identity` no puede depender de `organization` ([módulos](../architecture/modules.md)). Salen, con el rol del usuario en cada una, en `GET /api/v1/organizations`.
- La contraseña actual incorrecta en `POST /api/v1/me/password` da `400` y no `401`: el access token es válido, y un `401` haría que el cliente intentara refrescarlo.
- El cambio de contraseña revoca todas las sesiones del usuario, también la de quien lo hace: su refresh token da `401` y tiene que volver a iniciar sesión. Los access tokens ya emitidos siguen valiendo hasta caducar ([ADR-004](../adr/ADR-004-security-strategy.md)).
- `PATCH /api/v1/me` solo edita `displayName`. El email no cambia en V1, porque cambiarlo exige verificarlo (OW-037): un `email` en el cuerpo es una propiedad desconocida y da `400`. `GET` y `PATCH /api/v1/me` devuelven el `ETag` de la cuenta, y `PATCH` acepta `If-Match` (OW-016).

## Organizaciones (`organization`)

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `POST` | `/api/v1/organizations` | Autenticado | `201` y `ETag` (quien la crea queda como `OWNER`) | `400`, `422 quota-exceeded` (ya es `OWNER` de 5 organizaciones no borradas) | 1 |
| `GET` | `/api/v1/organizations` | Autenticado | `200`, paginado (solo aquellas de las que es miembro, con su rol). `sort` por `name` (por defecto) o `createdAt` | `400 invalid-parameter` | 1 |
| `GET` | `/api/v1/organizations/{orgId}` | `ORGANIZATION_READ` | `200` y `ETag` | — | 1 |
| `PATCH` | `/api/v1/organizations/{orgId}` | `ORGANIZATION_UPDATE` | `200` y `ETag` nuevo | `400` (`name` inválido o `null`), `403`, `409`, `412` | 1 |
| `DELETE` | `/api/v1/organizations/{orgId}` | `ORGANIZATION_DELETE` | `204` | `403` | 1 |

```jsonc
// POST /api/v1/organizations
{ "name": "CharityLink" }
// 201, Location: /api/v1/organizations/0192…, ETag: "0"
{ "id": "0192…", "name": "CharityLink", "myRole": "OWNER", "createdAt": "…", "version": 0 }

// GET /api/v1/organizations?page=0&size=20&sort=name,asc
{
  "items": [ { "id": "0192…", "name": "CharityLink", "myRole": "OWNER", "createdAt": "…" } ],
  "page": { "number": 0, "size": 20, "totalElements": 1, "totalPages": 1 }
}

// PATCH /api/v1/organizations/{orgId}, con If-Match: "0" (opcional)
{ "name": "Charity Link" }
// 200, ETag: "1"
{ "id": "0192…", "name": "Charity Link", "myRole": "OWNER", "createdAt": "…", "version": 1 }
```

- Quien no es miembro recibe `404` en cualquier endpoint con `{orgId}`, igual que con un id inexistente o una organización borrada.
- Borrar es lógico y publica `OrganizationDeleted`. La organización desaparece para todos sus miembros, también del listado, y deja de contar en la cuota de su `OWNER`.
- Validación de `name`: de 1 a 100 caracteres, sin caracteres de control, separadores de línea ni de formato bidireccional, y sin los espacios alrededor. No tiene que ser único.

## Miembros

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `GET` | `/api/v1/organizations/{orgId}/members` | `MEMBER_READ` | `200`, paginado. `sort` por `joinedAt` (por defecto, ascendente) | `400 invalid-parameter` | 1 |
| `PATCH` | `/api/v1/organizations/{orgId}/members/{userId}` | Según el rol de origen y el de destino; bajarse el propio rol no necesita permiso | `200` y `ETag` nuevo | `400`, `403` (también al subirse el propio rol), `404` (no es miembro), `409 business-rule-violation` (último `OWNER`), `412` | 1 |
| `DELETE` | `/api/v1/organizations/{orgId}/members/{userId}` | Ídem, o el propio usuario (abandonar) | `204` | `403`, `404` (no es miembro), `409` (último `OWNER`) | 1 |

```jsonc
// PATCH /api/v1/organizations/{orgId}/members/{userId}, con If-Match: "0" (opcional)
{ "role": "MEMBER" }
// 200, ETag: "1"
```

- Tocar `OWNER` o `ADMIN`, antes o después del cambio, exige `MEMBER_MANAGE_PRIVILEGED` (solo `OWNER`). Entre `MEMBER` y `VIEWER` basta `MEMBER_MANAGE_BASIC` (`OWNER` y `ADMIN`).
- Degradar o expulsar al único `OWNER` da `409` sea quien sea quien lo pida: la regla se comprueba antes que el permiso ([modelo de autorización](../security/authorization-model.md#reglas-que-la-matriz-no-expresa)).
- **Cambio incompatible con la v0.4.0 (OW-038):** se retira `POST /api/v1/organizations/{orgId}/members`. Añadía a quien ya tenía cuenta, sin su consentimiento, y su `404` decía si un email estaba registrado ([T-06](../security/threat-model.md)). Ahora la ruta solo admite `GET` y cualquier `POST` da `405`; los miembros entran con una [invitación](#invitaciones) que acepta la persona invitada. Un cliente que usara el alta debe pasar a `POST /api/v1/organizations/{orgId}/invitations`, con el mismo cuerpo (`email` y `role`) y los mismos permisos por rol, pero con otra respuesta: `201` con la invitación, no con el miembro, y sin `ETag`.

## Invitaciones

Sumar miembros a una organización es cosa de las invitaciones (OW-038): las crea quien puede gestionar el rol invitado y las acepta la persona invitada, con su propia cuenta. Quien invita no averigua si el email tiene cuenta.

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `POST` | `/api/v1/organizations/{orgId}/invitations` | `MEMBER_MANAGE_BASIC` o `_PRIVILEGED`, según el rol invitado | `201`, `Location: /api/v1/invitations/{id}` y la invitación, sin token | `400` (email o rol), `403`, `404`, `409 conflict` (ya es miembro, o ya tiene una invitación pendiente, caducada o no), `422 quota-exceeded` (miembros más invitaciones pendientes sin caducar: 50), `429 rate-limited` | 5 |
| `GET` | `/api/v1/organizations/{orgId}/invitations` | `MEMBER_MANAGE_BASIC` | `200`, paginado, con las pendientes y las caducadas. `sort` por `createdAt` (por defecto, ascendente), `expiresAt` o `email` | `400 invalid-parameter`, `403`, `404` | 5 |
| `GET` | `/api/v1/invitations/{invitationId}` | El de gestionar el rol de la invitación | `200`, la invitación, mientras esté pendiente o caducada | `403`, `404` (no existe, aceptada, revocada, o quien pide no es miembro de su organización) | 5 |
| `POST` | `/api/v1/invitations/{invitationId}/resend` | El de gestionar el rol de la invitación | `202` sin cuerpo | `403`, `404` (como el anterior), `422 quota-exceeded` (estaba caducada y ya no hay sitio), `429 rate-limited` | 5 |
| `DELETE` | `/api/v1/invitations/{invitationId}` | El de gestionar el rol de la invitación | `204`, también si estaba caducada | `403`, `404` | 5 |
| `POST` | `/api/v1/invitations/accept` | Autenticado | `200` con el ingreso en la organización | `400 validation-error` (falta `token`), `400 invalid-token`, `409 conflict` (ya es miembro), `422 quota-exceeded` | 5 |

```jsonc
// POST /api/v1/organizations/{orgId}/invitations
{ "email": "luis@example.com", "role": "VIEWER" }
// 201, Location: /api/v1/invitations/0192…
{ "id": "0192…", "organizationId": "0192…", "email": "luis@example.com", "role": "VIEWER", "status": "PENDING", "invitedBy": "0192…", "createdAt": "…", "expiresAt": "…" }

// POST /api/v1/invitations/accept, con la sesión de quien la recibe
{ "token": "oit_…" }
// 200
{ "organizationId": "0192…", "organizationName": "CharityLink", "role": "VIEWER", "joinedAt": "…" }
```

- **La respuesta de crear es la misma con y sin cuenta** ([T-06](../security/threat-model.md)): mismo estado, mismos headers y mismo cuerpo, sin el token. El `409` por un miembro solo le dice a quien invita algo que ya ve en la lista de miembros. El email se valida como en el registro (ASCII imprimible, hasta 254 caracteres) y se normaliza a minúsculas.
- **El token solo viaja en el email.** `oit_…`, de un solo uso, 256 bits; la base guarda su SHA-256. El email lo genera el listener después del commit y dice, con texto fijo, quién invita, a qué organización y con qué rol (quien invita no añade mensaje: [T-35](../security/threat-model.md)). Explica `POST /api/v1/invitations/accept` y, con `opswatch.web.base-url`, enlaza a `<base-url>/invitations/accept#token=<token>`, con el token en el fragmento. A quien no tiene cuenta le dice que se registre con ese email, lo verifique y acepte; registrarse no hace miembro a nadie.
- **Caducidad.** Una invitación vale 7 días (`opswatch.organization.invitations.ttl`). Una caducada sigue pendiente, con `status` `EXPIRED`, hasta que alguien la reenvía o la revoca: no se puede invitar otra vez al mismo email, y el `409` lo dice. No cuenta para la cuota de 50.
- **Reenviar una caducada** vuelve a contar para la cuota (una caducada no cuenta): si los miembros y las demás pendientes ya llenan la organización, `422 quota-exceeded` y la invitación queda como estaba.
- **Reenviar** fija una caducidad nueva y mata el token anterior en ese momento, antes de que salga el email con el nuevo: de los emails que hayan salido, solo vale el último. Crear y reenviar comparten dos límites: 20 por hora por organización y 20 por hora por usuario (`429 rate-limited` con `Retry-After`; [T-35](../security/threat-model.md)). Se autoriza antes de gastarlos, así que quien no puede invitar nunca gasta los de la organización.
- **Aceptar.** La cuenta debe estar activa y tener verificado el mismo email al que se invitó. Un token mal formado, desconocido, sustituido por un reenvío, caducado, revocado, aceptado, de una organización borrada, o de otra cuenta, da siempre el mismo `400 invalid-token`, sin gastar ni tocar nada: quien lo recibió por error no averigua a quién se invitó, y la invitación sigue valiendo para quien debía aceptarla. El motivo real queda solo en el log de seguridad ([observabilidad](../devops/observability.md)). Si ya es miembro, `409` y la invitación no se gasta. Se comprueba la cuota otra vez (miembros más las demás pendientes sin caducar) y la membresía entra con el rol de la invitación. No hay límite propio: el token tiene 256 bits.
- **Permisos y `404`.** Invitar, leer, reenviar y revocar piden el permiso del rol de la invitación (un `ADMIN` no toca invitaciones a `ADMIN` ni a `OWNER`); listar pide `MEMBER_MANAGE_BASIC`. Quien no es miembro recibe `404` sobre la invitación, sin nombrar la organización. Con una organización borrada, listar, leer, reenviar y revocar dan `404`, y aceptar da `invalid-token`.
- **Una invitación no sobrevive al permiso de quien la hizo.** Al quitar a un miembro, o al salir él, se revocan sus invitaciones abiertas (caducadas o no); al cambiarle el rol, las de un rol que el nuevo no puede dar (un `OWNER` pasado a `ADMIN` pierde las de `OWNER` y `ADMIN`; uno pasado a `MEMBER` o `VIEWER`, todas). Aceptar una de ellas da `invalid-token` y reenviarla, `404`.
- Las invitaciones aceptadas o revocadas dejan de salir en todos los endpoints. Se borran de la base 30 días después de caducar, aceptarse o revocarse ([retención](../database/data-retention.md)).

## Proyectos

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `POST` | `/api/v1/organizations/{orgId}/projects` | `PROJECT_WRITE` | `201` y `ETag` | `400`, `403`, `409` (nombre duplicado), `422 quota-exceeded` (20 proyectos) | 2 |
| `GET` | `/api/v1/organizations/{orgId}/projects` | `PROJECT_READ` | `200`, paginado. `sort` por `name` (por defecto) o `createdAt` | `400 invalid-parameter` | 2 |
| `GET` | `/api/v1/projects/{projectId}` | `PROJECT_READ` | `200` y `ETag` | — | 2 |
| `PATCH` | `/api/v1/projects/{projectId}` | `PROJECT_WRITE` | `200` y `ETag` nuevo | `400`, `403`, `409` (nombre duplicado o cambio concurrente), `412` | 2 |
| `DELETE` | `/api/v1/projects/{projectId}` | `PROJECT_WRITE` | `204` (borra sus monitores de forma asíncrona) | `403` | 2 |

```jsonc
// POST /api/v1/organizations/{orgId}/projects
{ "name": "Production", "description": "Servicios en producción" }
// GET /api/v1/projects/{projectId}, ETag: "2"
{
  "id": "0192…", "organizationId": "0192…", "name": "Production", "description": "…",
  "createdAt": "…", "updatedAt": "…", "version": 2
}

// PATCH /api/v1/projects/{projectId}, con If-Match: "2" (opcional)
{ "description": null }   // borra la descripción; sin el campo, se conserva
```

- Quien no es miembro de la organización del proyecto recibe `404` en los endpoints con `{projectId}`, igual que con un id inexistente o un proyecto borrado.
- `name`: de 1 a 100 caracteres, único en la organización sin distinguir mayúsculas (entre los no borrados), con las reglas de caracteres del nombre de la organización. `description`: opcional, hasta 500 caracteres, con las mismas reglas. En `PATCH`, `name: null` → `400` y `description: null` la borra.
- Borrar la organización borra sus proyectos en la misma transacción.
- Los monitores por estado de un proyecto los da `monitoring`: `GET /api/v1/projects/{projectId}/monitors/summary`. `organization` no puede depender de `monitoring` ([módulos](../architecture/modules.md#4-reglas-de-dependencia)).

## Monitores (`monitoring`)

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `POST` | `/api/v1/projects/{projectId}/monitors` | `MONITOR_WRITE` | `201` y `ETag` | `400`, `403`, `409 conflict` (nombre duplicado), `409 business-rule-violation` (la organización no tiene un `OWNER` activo, o la cuenta de quien pide está deshabilitada: OW-061), `422 target-not-allowed`, `422 quota-exceeded` (50 monitores por organización) | 2 |
| `GET` | `/api/v1/projects/{projectId}/monitors` | `MONITOR_READ` | `200`, paginado. Filtros `status` y `q` (nombre). `sort` por `name` (por defecto), `status` o `createdAt` | `400 invalid-parameter` | 2 |
| `GET` | `/api/v1/projects/{projectId}/monitors/summary` | `MONITOR_READ` | `200`: monitores del proyecto por estado | — | 2 |
| `GET` | `/api/v1/monitors/{monitorId}` | `MONITOR_READ` | `200` y `ETag` | — | 2 |
| `PATCH` | `/api/v1/monitors/{monitorId}` | `MONITOR_WRITE` | `200` y `ETag` nuevo | `400`, `403`, `409` (nombre duplicado o cambio concurrente), `412`, `422 target-not-allowed` | 2 |
| `POST` | `/api/v1/monitors/{monitorId}/pause` | `MONITOR_WRITE` | `200` con el monitor y su `ETag` (desde OW-032, resuelve el incidente activo) | `403`, `409` (ya pausado) | 2 |
| `POST` | `/api/v1/monitors/{monitorId}/resume` | `MONITOR_WRITE` | `200` con el monitor y su `ETag` | `403`, `409 conflict` (no estaba pausado), `409 business-rule-violation` (monitor suspendido, o la cuenta de quien pide está deshabilitada: OW-061) | 2 |
| `DELETE` | `/api/v1/monitors/{monitorId}` | `MONITOR_WRITE` | `204` | `403`, `409` (cambio concurrente) | 2 |

```jsonc
// POST /api/v1/projects/{projectId}/monitors
{
  "name": "Payments API",
  "url": "https://api.example.com/health",
  "httpMethod": "GET",                          // GET | HEAD, por defecto GET
  "expectedStatus": { "min": 200, "max": 299 }, // por defecto 200–299
  "intervalSeconds": 60,                         // 30–3600, por defecto 60
  "timeoutMs": 10000,                            // 1000–30000 y < interval, por defecto 10000
  "degradedThresholdMs": 2000,                   // opcional
  "followRedirects": true,                       // por defecto true
  "failureThreshold": 3,                         // 1–10, por defecto 3
  "recoveryThreshold": 2,                        // 1–10, por defecto 2
  "headers": [ { "name": "Authorization", "value": "Bearer s3cr3t" } ]    // máximo 10, solo escritura (OW-022)
}

// 201, GET /api/v1/monitors/{monitorId}
{
  "id": "0192…", "projectId": "0192…", "organizationId": "0192…",
  "name": "Payments API", "url": "https://api.example.com/health",
  "httpMethod": "GET", "expectedStatus": { "min": 200, "max": 299 },
  "intervalSeconds": 60, "timeoutMs": 10000, "degradedThresholdMs": 2000,
  "followRedirects": true, "failureThreshold": 3, "recoveryThreshold": 2,
  "headers": [ { "name": "Authorization", "value": null, "hasValue": true } ],
  "state": {
    "status": "UP", "statusChangedAt": "…",
    "lastCheckedAt": "…", "lastResponseTimeMs": 143, "lastHttpStatus": 200,
    "consecutiveFailures": 0, "nextCheckAt": "…"
  },
  "createdAt": "…", "updatedAt": "…", "version": 1
}
```

```jsonc
// GET /api/v1/projects/{projectId}/monitors/summary
{ "total": 4, "byStatus": { "PENDING": 0, "UP": 3, "DEGRADED": 0, "DOWN": 1, "PAUSED": 0 } }
```

Validaciones: ver el [modelo de dominio](../architecture/domain-model.md#monitor) y la [política SSRF](../security/ssrf-protection.md#capa-1-validación-al-guardar).

- La URL se guarda y se devuelve **normalizada** (esquema y host en minúsculas, host en punycode, sin fragmento).
- Un monitor nace en `PENDING`. No hay campo `enabled`: un monitor está pausado cuando su estado es `PAUSED`, y solo `pause` y `resume` lo cambian.
- **Monitores suspendidos (OW-061).** Un monitor está suspendido cuando su creador tiene la cuenta deshabilitada o su organización no tiene ningún `OWNER` activo. `SuspendedMonitorsJob` lo pausa solo ([motor](../architecture/monitoring-engine.md#suspensión-de-las-cuentas-deshabilitadas)), en menos de un minuto, y desde entonces:
  - `POST …/resume` da `409 business-rule-violation`. El `detail` dice qué hacer y no nombra la cuenta: si el creador está deshabilitado, `This monitor is suspended. Create it again to keep checking its URL.`; si la organización no tiene `OWNER` activo, `Monitoring is suspended in this organization: it has no active owner.`
  - `POST …/monitors` da el mismo `409` con `Monitoring is suspended in this organization: it has no active owner.` si la organización no tiene un `OWNER` activo.
  - Las dos operaciones dan también `409 business-rule-violation` (`This account cannot start monitors.`) a quien pide con la cuenta deshabilitada y un access token que aún no caducó (hasta 15 minutos). Esa cuenta sí puede editar, pausar y borrar un monitor de su organización durante ese rato: es el residual aceptado en [T-26](../security/threat-model.md).
  - Reactivar la cuenta no reanuda nada: los reanuda su dueño con `resume`. Los de una persona deshabilitada que sigue en un equipo con otro `OWNER` activo no los puede reanudar nadie más: se crean de nuevo.
  - El código es `business-rule-violation` y no `conflict`: `conflict` es de los duplicados, y la interfaz enseña el `detail` del primero.
- Las invariantes (por ejemplo, `timeoutMs` menor que el intervalo) se comprueban sobre el estado resultante: un `PATCH` que solo cambia uno de los dos puede dar `400`. El error es un `validation-error` sobre el campo que la rompe, con los códigos `not-below-interval` (`timeoutMs`), `above-timeout` (`degradedThresholdMs`) y `min-above-max` (`expectedStatus`).
- En `POST`, un campo opcional ausente o `null` toma su valor por defecto. En `PATCH`, `degradedThresholdMs: null` desactiva el estado degradado; los demás campos no admiten `null`. `expectedStatus` cambia solo los extremos que vienen (`{"max": 204}` conserva `min`). `headers` reemplaza la lista entera si viene en el cuerpo, y `[]` los quita todos.
- Un `PATCH` con `url` la vuelve a validar con la política SSRF, aunque sea la misma.
- `q` busca en el nombre sin distinguir mayúsculas, de forma literal (`%`, `_` y `\` no son comodines ni escapes), con 100 caracteres como máximo. `status` filtra por estado (`PENDING`, `UP`, `DEGRADED`, `DOWN` o `PAUSED`, en mayúsculas). `sort=status` ordena por el código del estado en orden alfabético.
- Quien no es miembro recibe `404` con el detalle del monitor (`monitor <id> was not found`), nunca del proyecto. Un monitor de un proyecto borrado da `404` aunque su limpieza asíncrona (OW-044) todavía no haya terminado.
- El `422 target-not-allowed` dice qué regla falla, nunca las IP resueltas.
- `headers` (OW-022) es de solo escritura: las respuestas dan cada nombre con `"value": null` y `hasValue`, y ningún rol lee un valor. Se guardan cifrados ([cifrado](../security/security-architecture.md#cifrado-de-datos-sensibles-en-la-base-de-datos)). Los espacios alrededor de un valor se quitan. Un header que no cumple la [capa 4 de la política SSRF](../security/ssrf-protection.md#capa-4-restricciones-de-la-petición) da `400 validation-error` sobre su campo (`headers[1].name`, `headers[1].value` o `headers`), con los códigos `forbidden`, `invalid-name`, `invalid-value`, `duplicate`, `too-long` y `too-many`. El mensaje nunca repite el valor.

## Checks y estadísticas

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `GET` | `/api/v1/monitors/{monitorId}/checks` | `MONITOR_READ` | `200` con cursor. Filtros `status`, `from`, `to`. `limit` de 50 por defecto y 200 como máximo | `400` (cursor inválido; `from` o `to` fuera de los años 1 a 9999, o `from` que no es anterior a `to`) | 3 |
| `GET` | `/api/v1/monitors/{monitorId}/stats` | `MONITOR_READ` | `200`. `window` = `24h`, `7d` o `30d` | `400` | 3 |

```jsonc
// GET /api/v1/monitors/{monitorId}/checks?limit=2
{
  "items": [
    { "checkedAt": "2026-09-28T10:03:00Z", "status": "DOWN", "httpStatus": null,
      "responseTimeMs": null, "failureReason": "TIMEOUT", "errorDetail": "no response within 10000 ms" },
    { "checkedAt": "2026-09-28T10:02:00Z", "status": "UP", "httpStatus": 200,
      "responseTimeMs": 143, "failureReason": null, "errorDetail": null }
  ],
  "nextCursor": "eyJ…"
}

// GET /api/v1/monitors/{monitorId}/stats?window=24h
{
  "window": "24h", "from": "…", "to": "…",
  "totalChecks": 1440, "up": 1428, "degraded": 5, "down": 7,
  "uptimePercent": 99.514,
  "responseTimeMs": { "avg": 151, "p50": 138, "p95": 290, "p99": 610 },
  "failuresByReason": { "TIMEOUT": 5, "UNEXPECTED_STATUS": 2 }
}
```

`uptimePercent` = `(up + degraded) / totalChecks × 100` sobre los checks de la ventana, con 3 decimales. Si no hay checks, `null`. Los percentiles solo cuentan los checks con respuesta, se redondean a milisegundos enteros y son `null` si ninguno la tuvo. La ventana termina ahora; sin `window`, `24h`. En el historial, `status` admite varios valores separados por comas, `from` es inclusivo y `to` exclusivo, y `from` que no es anterior a `to` da `400 invalid-parameter` (OW-028). Un `from` o un `to` fuera de los años 1 a 9999 también (OW-050): la base no los guarda ni los compara. La definición está en el [glosario](../architecture/domain-model.md#1-glosario).

## Incidentes (`incident`)

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `GET` | `/api/v1/organizations/{orgId}/incidents` | `INCIDENT_READ` | `200`, paginado, sin el timeline. Filtros `status` (varios, separados por comas), `projectId`, `monitorId`, `from` (inclusivo) y `to` (exclusivo) sobre `openedAt`. `sort`: `openedAt` (por defecto, descendente) o `resolvedAt` | `400 invalid-parameter` (también si `from` o `to` quedan fuera de los años 1 a 9999, o `from` no es anterior a `to`) | 4 |
| `GET` | `/api/v1/incidents/{incidentId}` | `INCIDENT_READ` | `200`, con el timeline | — | 4 |
| `POST` | `/api/v1/incidents/{incidentId}/acknowledge` | `INCIDENT_ACKNOWLEDGE` | `200` | `403`, `409 business-rule-violation` (no está `OPEN`, también si la recuperación lo resolvió a la vez) | 4 |

No hay endpoint de resolución manual en V1 ([por qué](../architecture/incident-lifecycle.md#por-qué-no-hay-resolución-manual-r6)).

```jsonc
// POST /api/v1/incidents/{incidentId}/acknowledge
{ "note": "Investigando con el proveedor de pagos" }   // opcional, máximo 500

// GET /api/v1/incidents/{incidentId}
{
  "id": "0192…", "organizationId": "0192…", "projectId": "0192…",
  "monitorId": "0192…", "monitorName": "Payments API",
  "status": "ACKNOWLEDGED", "cause": "TIMEOUT", "causeHttpStatus": null,
  "openedAt": "2026-09-28T10:03:00Z",
  "acknowledgedAt": "2026-09-28T10:06:00Z", "acknowledgedBy": { "id": "0192…", "displayName": "Ana" },
  "resolvedAt": null, "resolution": null, "durationSeconds": null,
  "timeline": [
    { "type": "OPENED", "occurredAt": "2026-09-28T10:03:00Z", "actor": null, "note": null },
    { "type": "ACKNOWLEDGED", "occurredAt": "2026-09-28T10:06:00Z",
      "actor": { "id": "0192…", "displayName": "Ana" }, "note": "Investigando con el proveedor de pagos" }
  ],
  "version": 1
}
```

- La autorización va por la organización del incidente, no por su proyecto: los incidentes de un proyecto o un monitor borrados siguen visibles como historial (OW-033). Quien no es miembro recibe `404` con el detalle del incidente.
- El cuerpo del acknowledge es opcional. La nota es una línea de hasta 500 caracteres, sin caracteres de control; se devuelve tal cual, y quien la muestre en una página la escapa.
- `acknowledgedBy` y el `actor` de cada entrada del timeline dan el nombre que el usuario tiene hoy; son `null` para lo que hizo el sistema y cuando la cuenta ya no existe. `durationSeconds` va de `openedAt` a `resolvedAt` y es `null` mientras el incidente está activo.
- Ordenado por `resolvedAt` descendente, los incidentes activos (sin `resolvedAt`) salen primero.
- El acknowledge y la resolución automática se serializan sobre la fila del incidente ([concurrencia](../architecture/incident-lifecycle.md#6-concurrencia-y-casos-límite)): no hay `409 concurrent-modification` en este endpoint.

## Canales de notificación (`notification`)

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `POST` | `/api/v1/organizations/{orgId}/notification-channels` | `CHANNEL_WRITE` | `201` y `ETag` (el webhook devuelve `signingSecret` **una sola vez**; el de email pide la confirmación de sus destinatarios) | `400`, `403`, `404` (proyecto inexistente, borrado o de otra organización), `422 target-not-allowed`, `422 quota-exceeded` (10 canales) | 4 |
| `GET` | `/api/v1/organizations/{orgId}/notification-channels` | `CHANNEL_READ` | `200`, paginado (configuración enmascarada). `sort` por `name` (por defecto) o `createdAt` | `400 invalid-parameter`, `403` | 4 |
| `GET` | `/api/v1/notification-channels/{channelId}` | `CHANNEL_READ` | `200` y `ETag` | `403` | 4 |
| `PATCH` | `/api/v1/notification-channels/{channelId}` | `CHANNEL_WRITE` | `200` y `ETag` nuevo (con destinatarios nuevos, pide su confirmación) | `400`, `403`, `404` (proyecto nuevo), `409 concurrent-modification`, `412`, `422 target-not-allowed` | 4 |
| `DELETE` | `/api/v1/notification-channels/{channelId}` | `CHANNEL_WRITE` | `204` | `403` | 4 |
| `POST` | `/api/v1/notification-channels/{channelId}/recipients/resend` | `CHANNEL_WRITE` | `202` sin cuerpo, también si no había nada que pedir | `403`, `404`, `409 conflict` (no es un canal de email), `429 rate-limited` (con `Retry-After`; solo si no cabe ninguna de las confirmaciones que había que pedir) | 5 |
| `POST` | `/api/v1/notification-recipients/confirm` | Pública | `204` | `400 validation-error` (falta `token`), `400 invalid-token` (mal formado, desconocido, caducado, ya usado o sustituido por una petición nueva: el mismo cuerpo siempre), `429 rate-limited` (más de 10 por minuto desde una IP) | 5 |
| `POST` | `/api/v1/notification-recipients/unsubscribe` | Pública | `204`, también si la dirección ya estaba dada de baja | `400 validation-error` (falta `token`), `400 invalid-token` (mal formado, firma que no cuadra, confirmación que no existe o token de otro tipo, como `ouc_` u `oct_`: el mismo cuerpo siempre), `429 rate-limited` (más de 10 por minuto desde una IP, con `resubscribe`) | 5 |
| `POST` | `/api/v1/notification-recipients/resubscribe` | Pública | `204`; solo cambia algo si la dirección estaba dada de baja | Los mismos que `unsubscribe`. Un `ouc_` da `400 invalid-token` | 5 |
| `POST` | `/api/v1/notification-recipients/one-click-unsubscribe?token=ouc_…` | Pública | `204`, también si la dirección ya estaba dada de baja | `400 invalid-token`, `400 validation-error` (falta `token` en la query o `List-Unsubscribe=One-Click` en el cuerpo), `405` a un `GET`, `415` si el cuerpo no es `application/x-www-form-urlencoded`, `429 rate-limited` (más de 60 por minuto desde una IP) | 5 |
| `POST` | `/api/v1/notification-channels/{channelId}/test` | `CHANNEL_WRITE` | `202` con la entrega `TEST`, `PENDING` (envío asíncrono) | `403`, `429` (5 por minuto por canal, con `Retry-After`) | 4 |
| `POST` | `/api/v1/notification-channels/{channelId}/rotate-secret` | `CHANNEL_WRITE` | `200` con el secreto nuevo, una sola vez, y `ETag` nuevo | `403`, `409` (no es un webhook) | 4 |
| `GET` | `/api/v1/notification-channels/{channelId}/deliveries` | `CHANNEL_READ` | `200`, paginado (estado de las entregas, las más recientes primero). `sort` por `createdAt` | `400 invalid-parameter`, `403` | 4 |

```jsonc
// POST /api/v1/organizations/{orgId}/notification-channels (EMAIL)
{ "name": "Guardia", "type": "EMAIL", "projectId": null, "email": { "recipients": ["oncall@example.com"] } }

// POST (WEBHOOK)
{ "name": "Slack bridge", "type": "WEBHOOK", "projectId": "0192…", "webhook": { "url": "https://hooks.example.com/opswatch" } }
// 201, Location: /api/v1/notification-channels/0192…, ETag: "0"
{
  "id": "0192…", "organizationId": "0192…", "projectId": "0192…", "name": "Slack bridge", "type": "WEBHOOK",
  "enabled": true, "email": null,
  "webhook": { "url": "https://hooks.example.com/…", "signingSecret": "whsec_…" },   // signingSecret: solo aquí y al rotar
  "createdAt": "…", "updatedAt": "…", "version": 0
}

// GET de un canal EMAIL: destinatarios enmascarados, cada uno con si recibe los avisos ahora
{ "id": "0192…", "type": "EMAIL", "email": { "recipients": [{ "address": "o***@example.com", "confirmed": false, "optedOut": false }] }, "webhook": null, … }

// PATCH /api/v1/notification-channels/{channelId}, con If-Match: "0" (opcional). Solo cambia lo que viene
{ "name": "Slack", "enabled": false, "projectId": null, "webhook": { "url": "https://hooks.example.com/otra" } }

// POST /api/v1/notification-recipients/confirm, sin sesión, con el token del email de confirmación
{ "token": "oct_…" }
// 204

// POST /api/v1/notification-recipients/unsubscribe y …/resubscribe, sin sesión, con el token del pie de un email (OW-049)
{ "token": "ous_…" }
// 204

// POST /api/v1/notification-recipients/one-click-unsubscribe?token=ouc_…, sin sesión, como lo hace el proveedor de correo (RFC 8058)
// Content-Type: application/x-www-form-urlencoded
List-Unsubscribe=One-Click
// 204

// POST /api/v1/notification-channels/{channelId}/test → 202. GET …/deliveries da páginas de lo mismo (OW-036)
{
  "id": "0192…", "channelId": "0192…", "incidentId": null, "eventType": "TEST", "status": "PENDING", "attempts": 0,
  "nextAttemptAt": "…", "lastAttemptAt": null, "lastError": null, "createdAt": "…", "sentAt": null
}
```

Cuerpo que recibe un webhook (`POST`, `Content-Type: application/json`, headers `X-OpsWatch-Signature` y `X-OpsWatch-Webhook-Version: 1`). Cómo verificar la firma, qué campos llegan y qué se espera de la respuesta: [guía para receptores de webhooks](webhooks.md) (OW-043):

```jsonc
{
  "id": "0192…",
  "type": "INCIDENT_OPENED",
  "occurredAt": "2026-09-28T10:03:00Z",
  "incident": {
    "id": "0192…", "status": "OPEN", "monitorId": "0192…", "monitorName": "Payments API",
    "projectId": "0192…", "cause": "TIMEOUT", "openedAt": "2026-09-28T10:03:00Z"
    // httpStatus si hubo respuesta; resolvedAt y resolution una vez resuelto. En una prueba (TEST), incident es null
  }
}
```

- `id` es el de la entrega: la entrega es at-least-once, y el receptor descarta los duplicados por él. `type` es `INCIDENT_OPENED`, `INCIDENT_RESOLVED` o `TEST`.
- OpsWatch no sigue redirects: un `3xx` cuenta como intento fallido, igual que cualquier respuesta fuera de `2xx` o que tarde más de 5 s (OW-043). La firma es `t=<segundos Unix>,v1=<HMAC-SHA256>` sobre `t + "." + cuerpo`, con el secreto `whsec_…` entero como clave.
- `POST …/test` crea una entrega `TEST` que procesa el mismo worker que las reales, así que aparece en `…/deliveries` (OW-036). Se autoriza antes del límite: quien no puede probar el canal no gasta sus pruebas. Un canal deshabilitado también la recibe, y el worker la deja `FAILED` con `channel disabled`. Un canal de email sin ningún destinatario entregable (ver abajo) también, y la deja `FAILED` con `no confirmed recipients`.
- `…/deliveries` da el estado y los intentos de cada entrega, nunca su contenido. `lastError` dice qué falló del servidor, nunca qué destinatario: `SMTP server unreachable`, `SMTP server timed out`, `SMTP authentication failed`, `SMTP server rejected the message or a recipient`, `channel disabled`, `no confirmed recipients` o `internal error: <excepción>`.
- Un canal limitado a un proyecto se borra, con sus entregas, cuando se borra el proyecto, y todos los de una organización cuando se borra la organización (OW-035).
- La configuración sale enmascarada para todos: cada destinatario con la dirección enmascarada (forma en el cambio incompatible de abajo) y la URL solo con su origen. Los destinatarios se guardan en minúsculas y sin repetir (`400` sobre `email.recipients`), de 1 a 10. La petición no cambia: `email.recipients` sigue siendo una lista de direcciones.
- **Cambio incompatible con la v0.4.0 (OW-046):** en la respuesta, `email.recipients` pasa de una lista de cadenas con la dirección enmascarada a una lista de objetos `{ "address": "o***@example.com", "confirmed": true }`, con el orden del canal. Un cliente que lea la lista como cadenas debe leer `address`. `confirmed` quiere decir «el canal envía a esta dirección ahora»: la dirección confirmó que quiere los avisos, o es de un miembro de la organización con la cuenta activa y el email verificado. Se calcula en cada lectura, así que un miembro que sale de la organización pasa a `false`. Desde OW-049 también hace falta que la dirección tenga su fila de confirmación y no esté dada de baja.
- **`optedOut` (OW-049).** Cada destinatario gana un campo: `{ "address": "o***@example.com", "confirmed": false, "optedOut": true }`. `optedOut` es `true` si la dirección se dio de baja de la organización; entonces `confirmed` es `false` aunque sea de un miembro verificado. Es un cambio compatible: solo se añade un campo.
- **Confirmar los destinatarios (OW-046, [T-35](../security/threat-model.md)).** Un canal de email solo envía avisos a una dirección que aceptó recibirlos o a un miembro verificado; quien tiene `CHANNEL_WRITE` ya no puede mandar avisos a una dirección ajena. Hay una confirmación por organización y dirección, que comparten todos sus canales: confirmar una vale para los demás canales que la listen, y la misma dirección en otra organización necesita la suya.
  - **Pedir.** Crear un canal de email, cambiar sus destinatarios con `PATCH` y reenviar piden la confirmación de las direcciones que siguen pendientes y no son de un miembro verificado. El email lo envía un listener después del commit, con el token (`oct_…`, de un solo uso, 256 bits; la base guarda su SHA-256) y texto fijo: solo nombra la organización y el canal, sin enlaces de seguimiento. Explica `POST /api/v1/notification-recipients/confirm` y, con `opswatch.web.base-url`, enlaza a `<base-url>/notification-recipients/confirm#token=<token>`, con el token en el fragmento. Desde OW-049 lleva también el pie de la baja (un `ous_…`) y, con `opswatch.api.base-url`, las cabeceras `List-Unsubscribe`: es el único email que recibe una dirección que nadie confirmó.
  - **Una petición nueva mata el token anterior** en el momento de pedirla, antes de que salga el email: de los emails que hayan salido, solo vale el último. Caduca a los 7 días (`opswatch.notification.recipients.ttl`).
  - **Confirmar** no pide sesión: quien tiene el token es a quien se envió. Un token mal formado, desconocido, caducado, ya usado o sustituido da siempre el mismo `400 invalid-token`, para que la respuesta no diga qué tokens existen; el motivo real queda en el [log de seguridad](../devops/observability.md#eventos-de-seguridad). El token viaja en el cuerpo, nunca en la ruta, para que no entre en los logs de acceso. Hay un límite de 10 por minuto por IP (`429 rate-limited` con `Retry-After`).
  - **Límites.** Una misma dirección recibe una petición por organización cada 24 h (`request-interval`), así que quitarla y volver a añadirla no reenvía el email antes. Además, crear, cambiar y reenviar comparten un presupuesto de 20 peticiones por hora por organización y 20 por hora por usuario. Si el presupuesto se agota al crear o cambiar un canal, el canal se guarda igual: las direcciones que no caben quedan pendientes y se piden con `resend`.
  - **`resend`** pide las direcciones del canal que siguen pendientes, no son de un miembro y no recibieron una petición en las últimas 24 h. Con cupo parcial pide las que caben y responde `202`; solo da `429` si había alguna que pedir y no cabe ninguna. Un canal de webhook da `409`. Se autoriza antes de gastar el presupuesto, así que quien no puede escribir el canal nunca gasta el de la organización.
  - **Los canales que ya existían no reciben la confirmación solos:** sus direcciones salen con `confirmed: false` y no reciben avisos hasta que alguien llama a `resend` o envía un `PATCH` que cambia la lista de destinatarios (uno con la misma lista no la toca). Eso vale también para un miembro verificado: sin fila no hay token de baja, así que no es entregable.
- **Darse de baja (OW-049, [T-35](../security/threat-model.md)).** Quien recibe emails de una organización se da de baja desde el propio email, sin cuenta. Qué se envía y cómo se usa: [guía de los avisos por email](email-notices.md).
  - **Dos tokens por confirmación, derivados y sin guardar.** `ous_…` va en el pie de cada email (en el enlace, dentro del fragmento) y sirve para darse de baja y para deshacerla. `ouc_…` va en la URL de `List-Unsubscribe` y **solo** da de baja: esa URL queda en logs de proveedores y proxies, y un token que también deshiciera la baja volvería a suscribir a quien lo lea ahí. Los dos son un HMAC del id de la confirmación con la clave de huellas y un propósito propio; no caducan, y se invalidan si la confirmación desaparece. Un `oct_` (confirmar) no sirve aquí, ni al revés.
  - **`unsubscribe`** pasa la dirección a `OPTED_OUT`: la organización no le envía nada más (avisos, pruebas ni peticiones de confirmación), aunque sea de un miembro verificado. Si había una confirmación en curso, su `oct_` deja de servir. Repetirla no cambia nada y responde igual.
  - **`resubscribe`** devuelve a `CONFIRMED` solo una dirección que estaba dada de baja. En cualquier otro estado no hace nada y responde `204`: el token de baja no confirma una dirección que nunca se dio de baja. Es la propia persona, con un token que solo llega a su buzón: equivale a confirmar, así que la dirección queda `CONFIRMED` aunque fuera de un miembro.
  - **Todo fallo da el mismo `400 invalid-token`** (mal formado, firma que no cuadra, confirmación que no existe, token de otro tipo), para que la respuesta no diga qué confirmaciones existen. El motivo real queda en el [log de seguridad](../devops/observability.md#eventos-de-seguridad). Los tokens de `unsubscribe` y `resubscribe` viajan en el cuerpo; el de un clic, en la query, porque el proveedor llama a una URL fija.
  - **El de un clic** (`one-click-unsubscribe`) sigue RFC 8058: solo acepta un `POST` con `Content-Type: application/x-www-form-urlencoded` y `List-Unsubscribe=One-Click` en el cuerpo. Un `GET` da `405`, así que un antivirus o una vista previa que abre la URL no da de baja a nadie.
  - **Límites por IP** (IPv6 por prefijo /64): `unsubscribe` y `resubscribe` comparten 10 por minuto, como `confirm`. El de un clic tiene 60: lo llama el servidor del proveedor de correo, desde pocas IP compartidas por muchos lectores, y con 10 se perderían bajas legítimas. Los tokens tienen 256 bits de HMAC: el límite frena el abuso, no la fuerza bruta.
- **Qué se envía.** El worker de entregas comprueba, justo antes de enviar y fuera de transacción, qué destinatarios son entregables (con fila, sin baja, y confirmados o miembros verificados), y envía solo a esos, en el orden del canal. El resto se omite sin error. Cada destinatario recibe su propio mensaje, con un único `To`, todos en una sola conexión SMTP: nadie ve las direcciones de los demás (OW-049). La entrega queda `SENT` si sale al menos uno; los fallos de los demás se registran con el número y el id de la entrega, nunca con la dirección, y no se reintentan. Si no sale ninguno, falla con el motivo del primero y se reintenta, a todos, según la política de siempre. Si no queda ningún entregable, la entrega acaba `FAILED` con `lastError` `no confirmed recipients` en el primer intento, sin reintentos, igual que `channel disabled`; la prueba del canal (`POST …/test`) pasa por el mismo worker y acaba igual. Si falla la lectura de las confirmaciones, cuenta como `internal error` del intento, con reintento, y no se envía nada.
- El tipo no cambia nunca. En `PATCH`, `email` o `webhook` (el del tipo del canal) reemplaza esa parte entera; una URL nueva conserva el secreto. `projectId: null` hace que el canal reciba los incidentes de todos los proyectos.

## Audit log (`audit`)

| Método | Ruta | Permiso | Éxito | Errores específicos | Fase |
|---|---|---|---|---|---|
| `GET` | `/api/v1/organizations/{orgId}/audit-log` | `AUDIT_READ` (`OWNER` y `ADMIN`) | `200` con cursor, de la entrada más reciente a la más antigua. Filtros `action` (repetible), `actorId`, `from` (inclusivo) y `to` (exclusivo) sobre `occurredAt`. `limit` de 50 por defecto y 200 como máximo | `400 invalid-parameter` (`action` fuera del catálogo, `actorId` que no es un UUID, `from` o `to` que no son un instante ISO-8601 o quedan fuera de los años 1 a 9999, `from` que no es anterior a `to`, `cursor` o `limit` inválidos), `403` (`MEMBER` y `VIEWER`) | 5 |

No hay endpoint de escritura: las entradas las escribe el servidor al hacerse cada acción ([cómo](../architecture/events.md#audit-el-audit-log-ow-040)), y nada las edita ni las borra salvo la purga a los 365 días.

```jsonc
// GET /api/v1/organizations/{orgId}/audit-log?action=member.role_changed&action=member.removed&limit=2
{
  "items": [
    {
      "id": "0192…", "occurredAt": "2026-12-12T10:06:00Z", "action": "member.role_changed",
      "actor": { "id": "0192…", "displayName": "Ana" },
      "target": { "type": "member", "id": "0192…" },
      "details": { "from": "MEMBER", "to": "ADMIN" },
      "requestId": "5c0e8f3a-…"
    },
    {
      "id": "0192…", "occurredAt": "2026-12-12T10:03:00Z", "action": "member.removed",
      "actor": { "id": "0192…", "displayName": "Ana" },
      "target": { "type": "member", "id": "0192…" },
      "details": { "role": "VIEWER" },
      "requestId": "9d41b7e2-…"
    }
  ],
  "nextCursor": "eyJ…"
}
```

- **Filtros.** `action=` vacío equivale a no filtrar, como `status=` en el historial de checks. `actorId` es un UUID en su forma completa de 36 caracteres. Con varios filtros, la entrada tiene que cumplirlos todos; con varias `action`, basta una.
- **Cada `item`:** `id`, `occurredAt`, `action`, `actor`, `target` (`type` e `id`), `details` y `requestId`. `nextCursor` es `null` en la última página. Paginación y cursor: [guía de la API](api-guidelines.md#por-cursor-keyset-series-temporales).
- **Orden.** `occurredAt` descendente y, a igualdad, `id` descendente. Varias entradas de una misma transacción comparten instante (borrar una organización con sus proyectos), y el cursor lleva el `id` para que ninguna se salte entre páginas.
- **`actor`** es `{ "id", "displayName" }`, con el nombre que la cuenta tiene hoy, resuelto en lote para toda la página. Si la cuenta ya no existe, el `id` se mantiene y `displayName` es `null`. Todo el `actor` es `null` cuando no hubo usuario: el titular de un buzón que confirma o se da de baja no tiene cuenta, o la pausa de un monitor la hizo el sistema (`monitor.paused` con `cause` `account-disabled`). Nunca lleva el email.
- **`requestId`** es el `X-Request-Id` de la petición que provocó la acción: el que mandó el cliente o, si no mandó uno válido, el que generó el servidor. Lo elige el cliente, así que es un dato para correlacionar con los logs, no una prueba. Es `null` en las bajas en cascada, que corren en listeners asíncronos fuera de la petición.
- **Permiso.** `AUDIT_READ` lo tienen `OWNER` y `ADMIN`. Un `MEMBER` o un `VIEWER` reciben `403`, y quien no es miembro, `404`. La organización borrada también da `404`: sus entradas se conservan hasta la purga, para soporte, pero la API no las lee.
- **Solo se escribe cuando algo cambia.** Un `PATCH` que deja el nombre igual, un cambio de rol al mismo rol o una baja repetida no dejan entrada. Una acción que se revierte tampoco, y si la entrada no se puede escribir, la acción falla (fail-closed).
- **Qué nunca contiene.** Ninguna entrada lleva una URL de webhook, un secreto, una dirección de email ni un token, ni en `details` ni en ninguna otra columna. Sí lleva nombres (de proyectos, monitores y canales borrados, de canales creados, y el anterior y el nuevo de una organización renombrada): son etiquetas que ven todos los miembros, y después del borrado la API ya no los muestra. Se conservan 365 días después de borrar lo nombrado.

**Catálogo de acciones** (cerrado: `action` solo admite estos valores):

| Acción | `target` | `details` | Actor |
|---|---|---|---|
| `organization.updated` | `organization` | `{ "name": { "from", "to" } }` | Quien renombra |
| `organization.deleted` | `organization` | `{}` | Quien borra |
| `invitation.created` | `invitation` | `{ "role" }` | Quien invita |
| `invitation.revoked` | `invitation` | `{ "reason": "manual" \| "inviter-lost-permission" }` | Quien revoca. En la automática, quien expulsa o degrada a quien invitó, o este mismo si se va |
| `member.joined` | `member` (el id del usuario) | `{ "role", "invitationId" }` | El que se une |
| `member.role_changed` | `member` | `{ "from", "to" }` | Quien cambia el rol (el propio miembro, si baja el suyo) |
| `member.removed` | `member` | `{ "role" }` | Quien expulsa |
| `member.left` | `member` | `{ "role" }` | El que se va |
| `project.deleted` | `project` | `{ "name", "cause": "request" \| "organization-deleted" }` | Quien borra el proyecto o la organización |
| `monitor.deleted` | `monitor` | `{ "name", "projectId", "cause": "request" \| "project-deleted" }` | Quien borra el monitor o el proyecto |
| `monitor.paused` | `monitor` | `{ "projectId", "cause": "request" \| "account-disabled" }` | Quien pausa. Ninguno con `account-disabled`: la pausa es del sistema (OW-061). Las entradas anteriores a OW-061 no llevan `cause` y siguen siendo válidas |
| `monitor.resumed` | `monitor` | `{ "projectId" }` | Quien reanuda |
| `channel.created` | `channel` | `{ "name", "type", "projectId" }` (`projectId` nulo: todos los proyectos) | Quien crea |
| `channel.updated` | `channel` | `{ "changed": [...] }`: los nombres de los campos que cambiaron, sin sus valores (`name`, `enabled`, `projectId`, `email`, `webhook`) | Quien edita |
| `channel.deleted` | `channel` | `{ "name", "type", "cause": "request" \| "project-deleted" \| "organization-deleted" }` | Quien borra el canal, el proyecto o la organización |
| `channel.secret_rotated` | `channel` | `{}` | Quien rota |
| `recipient.confirmed` | `recipient` (el id de la confirmación) | `{}` | Ninguno: el titular del buzón |
| `recipient.opted_out` | `recipient` | `{ "via": "link" \| "one-click" }` | Ninguno |
| `recipient.opted_in` | `recipient` | `{}` | Ninguno |

- **`type` de un canal** es `EMAIL` o `WEBHOOK`. Los roles (`role`, `from`, `to`) son `OWNER`, `ADMIN`, `MEMBER` o `VIEWER`.
- **`member.removed` y `member.left`** son el mismo hecho visto desde dos lados: en el segundo, el actor y el `target` son el mismo usuario.
- **`channel.updated`** lista los campos de `PATCH …/notification-channels/{channelId}` que cambiaron de verdad, no los que vinieron en la petición. Cambiar la URL, los destinatarios o el nombre deja `webhook`, `email` o `name` en la lista, sin el valor.
- **Las bajas en cascada** dejan una entrada por cada cosa que se va, con su `cause`, y el actor es quien borró el proyecto o la organización. Borrar una organización con un proyecto, un monitor y un canal deja `organization.deleted`, `project.deleted` (`organization-deleted`), `monitor.deleted` (`project-deleted`) y `channel.deleted` (`organization-deleted`, porque el proyecto se fue con su organización; `project-deleted` si solo se borró el proyecto).
- **Las acciones de los destinatarios** (`recipient.*`) las hace el titular de un buzón, con un token del email y sin cuenta, así que no tienen actor. Un token `ous_` válido podría alternar la baja y el alta para llenar el audit log de su organización: los límites por IP lo frenan (el alta y la baja por enlace comparten 10 por minuto; la baja de un clic tiene 60 aparte, así que alternando el alta con ella salen unas 20 entradas por minuto y por IP), y la repetición idempotente no escribe nada ([T-37](../security/threat-model.md)).

## Operación (no forma parte de `/api/v1`)

| Ruta | Puerto | Acceso |
|---|---|---|
| `/actuator/health/liveness`, `/actuator/health/readiness` | 8081 (management) | Red interna y healthcheck de Docker |
| `/actuator/prometheus` | 8081 | Red interna (Prometheus en la Fase 7) |
| `/v3/api-docs`, `/swagger-ui.html` | 8080 | `local` y `staging` |

## Endpoints futuros (fuera de V1)

| Ruta | Fase |
|---|---|
| `GET /api/v1/public/status-pages/{slug}` | 8 |
| Stream de eventos en tiempo real (SSE o WebSocket) | 8 ([ADR-013](../adr/ADR-013-realtime-transport.md)) |
