# Threat model

Estado: diseño inicial · Última revisión: 2026-12-14 · Método: STRIDE por elemento sobre un diagrama de flujo de datos

Se revisa al cerrar cada fase y cada vez que aparece una interacción externa nueva (un canal de notificación, un servicio extraído, un endpoint público).

## 1. Alcance

V1: la aplicación `opswatch`, PostgreSQL, el reverse proxy, las peticiones salientes (checks, webhooks, SMTP), el pipeline de CI/CD y el host de despliegue. El frontend queda fuera porque no existe en V1.

## 2. Activos

| Activo | Por qué importa |
|---|---|
| A1. Credenciales de usuario (hashes) y refresh tokens | Toma de cuentas |
| A2. Clave de firma JWT | Quien la tenga emite tokens de cualquier usuario |
| A3. Clave de cifrado de datos | Da acceso a los headers de monitores y a los secretos de webhooks de todos los tenants |
| A4. Headers secretos de los monitores | Credenciales de APIs de **terceros**: la brecha saldría del propio sistema |
| A5. Datos de cada organización (monitores, URL internas del cliente, incidentes) | Confidencialidad entre tenants |
| A6. Red interna e infraestructura (metadata cloud, PostgreSQL, management) | Pivote a toda la infraestructura |
| A7. Disponibilidad del servicio | Un monitor que no monitorea es peor que no tener ninguno: da falsa tranquilidad |
| A8. Reputación e IP del servidor | Si se usa para atacar a terceros, la IP acaba en listas negras y el proveedor suspende la cuenta |
| A9. Pipeline e imagen publicada | Un compromiso de la cadena de suministro llega a producción |

## 3. Actores de amenaza

| Actor | Capacidad |
|---|---|
| Anónimo en internet | Llama a los endpoints públicos (auth y, en la Fase 8, las páginas de estado) |
| Usuario registrado malicioso | Tiene cuenta propia y su propia organización. Controla URLs, headers y el DNS de sus dominios |
| Miembro con privilegios limitados | `VIEWER` o `MEMBER` que intenta escalar dentro de su organización |
| Endpoint monitoreado hostil | Controla las respuestas: tiempos, headers, redirects, TLS |
| Receptor de webhooks hostil | Ídem para las notificaciones |
| Atacante con un token robado | Tiene un access token o un refresh token de otra persona |
| Atacante de la cadena de suministro | Una dependencia o una acción de GitHub comprometida |
| Persona con acceso al host o a las copias de seguridad | Lee el disco o los volúmenes |

## 4. Diagrama de flujo de datos y fronteras de confianza

```mermaid
flowchart LR
    subgraph internet["Internet (no confiable)"]
        user["Usuario / atacante"]
        target["Endpoints monitoreados"]
        hook["Receptores de webhooks"]
    end
    subgraph host["VPS"]
        subgraph edge["Borde"]
            caddy["Caddy (TLS)"]
        end
        subgraph appnet["Red interna de Docker"]
            app["opswatch"]
            db[("PostgreSQL")]
        end
        secrets["/run/secrets"]
    end
    smtp["Proveedor SMTP"]
    subgraph supply["Cadena de suministro"]
        gh["GitHub + Actions"]
        reg["GHCR"]
        deps["Maven Central / imágenes base"]
    end

    user -- "TB1: HTTPS" --> caddy
    caddy -- "TB2: HTTP interno" --> app
    app -- "TB3: JDBC" --> db
    app -- "TB4: salida a URL de usuario" --> target
    app -- "TB4" --> hook
    app -- "TB5: SMTP" --> smtp
    secrets -- "TB6: lectura al arrancar" --> app
    deps --> gh --> reg -- "TB7: pull" --> host
```

| Frontera | Cruce |
|---|---|
| TB1 | Internet → reverse proxy |
| TB2 | Reverse proxy → aplicación |
| TB3 | Aplicación → base de datos |
| TB4 | **Aplicación → destinos arbitrarios (salida dirigida por el usuario)** |
| TB5 | Aplicación → proveedor de email |
| TB6 | Secretos → aplicación |
| TB7 | Cadena de suministro → producción |

## 5. STRIDE por elemento

Leyenda de fase: el número indica en qué fase se implementa el control. **Residual** es el riesgo que queda una vez aplicado.

### 5.1 Autenticación y sesión (`identity`, TB1)

| ID | STRIDE | Amenaza | Control | Fase | Residual |
|---|---|---|---|---|---|
| T-01 | S | Fuerza bruta o credential stuffing | Rate limit por IP y por email, bcrypt con coste 12, rechazo de contraseñas comunes al fijarlas, sin bloqueo de cuentas | 1 | Bajo |
| T-02 | S | Robo del access token (XSS en el cliente, logs) | TTL de 15 min, token en memoria, nunca en logs | 1 | Medio: válido hasta que caduca |
| T-03 | S | Robo del refresh token | `HttpOnly`, `Secure`, `SameSite=Strict`, rotación, detección de reutilización | 1 | Bajo |
| T-04 | T | Falsificación de un JWT (`alg: none`, confusión de algoritmo) | Algoritmo fijado a RS256, validación de `iss` y `aud` con el Resource Server estándar | 1 | Bajo |
| T-05 | I | Enumeración de usuarios en el login | Respuesta y tiempo uniformes (hash señuelo) | 1 | Bajo |
| T-06 | I | Enumeración de usuarios en el registro, en el reenvío de la verificación, en el reset de contraseña y al sumar miembros | **Registro (OW-037): mitigado.** `202` sin cuerpo ni `Location` para un email nuevo y para uno registrado, bcrypt y una escritura en los dos caminos, y los emails después del commit; el dueño de un email registrado recibe un aviso (como mucho uno por hora) y quien se registra no ve nada. Rate limit del registro. **Reenvío:** `202` siempre y límites de 5/hora por IP y 3/hora por email. **Reset de contraseña (OW-047): mitigado.** `POST /auth/password-reset` responde `202` sin cuerpo y con los mismos headers exista o no la cuenta, con los mismos límites (5/hora por IP y 3/hora por email) y sin enviar nada a una cuenta deshabilitada o inexistente. Contra la toma de cuenta con un token filtrado: 30 minutos de vida, un solo uso, 256 bits, el token anterior muere al pedir otro, el token va en el fragmento del enlace y no en una URL que llegue al servidor, y al confirmar se revocan todas las sesiones y la cuenta recibe un aviso sin token. El reset es la salida de una cuenta sin verificar registrada con un email ajeno (*pre-hijacking*): verifica el email y fija una contraseña que el atacante no conoce. La contraseña nueva pasa por la política y por la lista de contraseñas comunes antes de gastar el token, y la confirmación tiene su propio límite (10/min por IP). **Miembros (OW-038): mitigado.** Se retiró el alta directa por email (`POST …/members`), cuyo `404` decía si un email tenía cuenta. Se entra por invitación: `POST …/invitations` da el mismo `201`, con los mismos headers y cuerpo, tenga o no cuenta el email (la invitación se guarda igual y el email sale después del commit, así que la respuesta no espera al SMTP), y el `409` solo avisa de que el email es de un miembro, que quien invita ya ve en la lista. Aceptar no revela a quién se invitó: un token de otra cuenta, sin verificar, caducado, revocado, sustituido o de una organización borrada da el mismo `invalid-token`, sin gastar la invitación; el motivo solo queda en el log de seguridad. Registrarse con un email invitado no hace miembro a nadie: hay que verificarlo y aceptar | 1 → 5 | Registro: Bajo, con un residual aceptado: un email registrado que ya recibió el aviso en la última hora no escribe nada, y el camino del email nuevo inserta la cuenta y la publicación. Son milisegundos frente al bcrypt, acotados por el límite del registro (5/hora por IP). Reenvío: Bajo, con un residual aceptado: una cuenta sin verificar hace además un `INSERT` en el registro de eventos, y esos milisegundos de más podrían medirse; los límites del reenvío (5/hora por IP, 3/hora por email) acotan cuántas veces se puede medir. Reset: Bajo, con el mismo residual que el reenvío: una cuenta activa publica además un evento y escribe una fila en el registro de eventos, y los mismos límites acotan las mediciones. Queda, y se acepta, que quien controla el buzón de la víctima puede cambiar su contraseña (es lo que el reset hace por diseño), y que los access tokens ya emitidos siguen valiendo hasta 15 minutos tras el cambio (ADR-004). Miembros: Bajo, con un residual aceptado: crear con un email que tiene cuenta consulta además una membresía, milisegundos que no se pueden distinguir de la variación de la red y que acotan los 20 por hora por usuario y por organización |
| T-07 | R | Un usuario niega haber cambiado roles o borrado monitores | Timeline de incidentes. **Audit log (OW-040): mitigado.** Cada acción sensible de una organización (roles, expulsiones, invitaciones, borrados de proyectos, monitores y canales, pausas y reanudaciones, cambios de canales y de destinatarios) deja una entrada con quien la hizo, **en la transacción de la propia acción**: no hay acción confirmada sin su entrada ni entrada de una acción revertida, y si la entrada no se puede escribir, la acción falla (fail-closed: `@EventListener` síncrono con `MANDATORY`, no `@ApplicationModuleListener`). Las bajas en cascada dejan una entrada por objeto, con su causa y con quien borró el proyecto o la organización, también los canales, que se borran físicamente. Solo lo leen `OWNER` y `ADMIN` (`AUDIT_READ`; `404` a quien no es miembro), no hay endpoint de escritura y nada borra entradas salvo la purga a los 365 días. `details` va tipado por acción y nunca lleva URLs, secretos, direcciones de email ni tokens | 5 | Bajo: el `request_id` lo elige el cliente y es un dato, no una prueba; la tabla no es a prueba de manipulación para quien tenga escritura en la base de datos (sin firma ni cadena de hashes ni copia aparte); y una entrada se conserva solo 365 días |
| T-08 | E | Filtración de la clave de firma JWT | Docker secret, permisos 0400, fuera de la imagen, rotación con `kid` | 0–1 | Bajo |
| T-09 | S | CSRF sobre refresh y logout | `SameSite=Strict`, comprobación de `Origin`, solo JSON | 1 | Bajo |

### 5.2 Datos de los tenants (API REST, TB1–TB3)

| ID | STRIDE | Amenaza | Control | Fase | Residual |
|---|---|---|---|---|---|
| T-10 | I | IDOR: leer el monitor, el incidente o el canal de otra organización por id | Tenant resuelto desde el recurso, `404` a quien no es miembro, tests de IDOR por endpoint | 1–2 | Bajo |
| T-11 | E | Un `VIEWER` edita o un `ADMIN` se asigna `OWNER`; o un `OWNER` expulsado deja una invitación a un cómplice que entra después como `OWNER` | Matriz RBAC en código y tests de la matriz completa. Invitaciones (OW-038): invitar, reenviar y revocar piden el permiso del rol invitado, y al quitar a un miembro (expulsión o salida) o cambiarle el rol, **se revocan en la misma transacción sus invitaciones abiertas, caducadas o no, que su rol nuevo no puede dar** (todas si sale), con `org.invitation.revoked` y `event.reason` `inviter-lost-permission`. La revocación va con la organización bloqueada, así que no se cruza con una aceptación; no hace falta comprobar al aceptar quién invitó | 1 → 5 | Bajo |
| T-12 | T | Mass assignment (`organizationId`, `projectId`, `role` en DTOs que no los aceptan) | DTOs por operación y propiedades desconocidas → `400` | 1 | Bajo |
| T-13 | T | SQL injection (filtros, `sort`) | Consultas parametrizadas y lista blanca de ordenación | 1 | Bajo |
| T-14 | I | Lectura de los secretos de los headers a través de la API | Valores de solo escritura, enmascarados siempre | 2 | Bajo |
| T-15 | D | Un usuario agota recursos (miles de monitores o proyectos) | Cuotas por organización y por usuario. Contra la saturación de la API: 300 peticiones por minuto por usuario autenticado, con `429 rate-limited` y `Retry-After`, además de los límites propios de cada endpoint (OW-041, [seguridad §8](security-architecture.md#8-rate-limiting)) | 2 | Bajo |
| T-16 | E | Condición de carrera que deja una organización sin `OWNER` o con un rol inconsistente | `FOR UPDATE` sobre la organización y `@Version` | 1 | Bajo |
| T-17 | I | Mensajes de error que filtran información interna | Problem Details genéricos y detalle solo en el log | 0 | Bajo |

### 5.3 Motor de checks y salida (TB4)

| ID | STRIDE | Amenaza | Control | Fase | Residual |
|---|---|---|---|---|---|
| T-20 | E / I | **SSRF** hacia la red interna, la metadata o localhost | Las 8 capas de [ssrf-protection.md](ssrf-protection.md) | 2–3 | Bajo |
| T-21 | E | DNS rebinding | `GuardedDnsResolver` con IP fijada | 3 | Bajo |
| T-22 | E | Redirect hacia un destino interno | Revalidación por salto | 3 | Bajo |
| T-23 | D | Un destino hostil agota los hilos o la memoria (goteo lento, headers enormes, compresión) | Deadline total, límites de headers, sin cuerpo, sin descompresión, semáforo | 3 | Bajo |
| T-24 | D | Muchos destinos lentos a la vez saturan el motor | Semáforo, lag medido, sin catch-up, degradación suave. Un host lento no ocupa más de 10 permisos por instancia: el resto queda para los demás destinos (OW-041) | 3 | Medio: degrada la frecuencia de los checks de todos |
| T-25 | I | Escaneo de puertos de hosts **públicos** con el motor | Lista restringida de puertos, cuotas, intervalo mínimo | 2 | Medio |
| T-26 | D (a terceros) | OpsWatch como amplificador contra una víctima | Cuotas, intervalo mínimo, rate limit del registro; límite de 10 checks en vuelo por host y por instancia, con el resto aplazado (OW-041); gauge de concentración y aviso `monitor.host_concentration`; User-Agent identificable | 2 → 5 | Medio → Bajo |
| T-27 | I | Credenciales de los headers reenviadas a otro host por un redirect | Headers solo al mismo origen | 3 | Bajo |
| T-28 | T | Un destino devuelve datos que se guardan y se muestran (inyección almacenada) | No se guarda el cuerpo. `error_detail` es un texto propio, no el de la respuesta | 3 | Bajo |

### 5.4 Notificaciones (TB4, TB5)

| ID | STRIDE | Amenaza | Control | Fase | Residual |
|---|---|---|---|---|---|
| T-30 | E | SSRF a través de la URL de un webhook | Misma política de `egress` y solo `https` | 4 | Bajo |
| T-31 | S | Un tercero envía notificaciones falsas al receptor haciéndose pasar por OpsWatch | Firma HMAC con marca de tiempo | 4 | Bajo |
| T-32 | I | Lectura de la URL o del secreto de un webhook | Cifrado en reposo, enmascarado en la API | 4 | Bajo |
| T-33 | D | Un receptor lento bloquea las entregas | Timeout de 5 s, worker con backoff, límite de intentos | 4 | Bajo |
| T-34 | T | Inyección en las plantillas de email (nombres con HTML) | Escapado en las plantillas | 4 | Bajo |
| T-35 | D (a terceros) | Uso de OpsWatch para enviar spam a destinatarios arbitrarios | Límite de destinatarios por canal y de canales por organización, rate limit del endpoint de prueba. **Cerrado por OW-046 (destinatarios de los canales de email):** un canal solo envía avisos y pruebas a una dirección que confirmó que los quiere o a un miembro de la organización con la cuenta activa y el email verificado, calculado al enviar (un miembro que sale deja de recibirlos). El único email que recibe una dirección sin confirmar es el de confirmación, y está limitado: una petición por dirección y organización cada 24 h (quitar la dirección y volver a añadirla no salta el límite, porque la purga espera esas 24 h), 20 por hora por organización y 20 por hora por usuario, compartidos por crear, cambiar y reenviar, y contados en la base con el bloqueo de la organización. El contenido es fijo (solo se nombran la organización y el canal, escapados), el token es de 256 bits, de un solo uso, de 7 días, solo se guarda su SHA-256 y viaja en el cuerpo y en el fragmento del enlace; una petición nueva mata el anterior. `confirm` es público, pero responde siempre el mismo `400 invalid-token` y tiene un límite de 10 por minuto por IP. La dirección se guarda cifrada (`SecretCipher`, ligada a su fila) y se busca por una huella HMAC-SHA256 con clave propia, no por un SHA-256 que un diccionario de emails invertiría. **Invitaciones (OW-038):** cada invitación manda un email a una dirección cualquiera, así que crear y reenviar comparten 20 por hora por organización y 20 por hora por usuario (con 5 organizaciones por usuario, el límite por organización solo dejaba 100 emails por hora a una cuenta), se autorizan antes de gastarlos, y el contenido es fijo: quien invita no añade texto, solo se nombran a sí mismo (el nombre de su cuenta), la organización y el rol, escapados en la plantilla. Una sola invitación pendiente por email y organización. Un email enviado se reintenta solo si falló el SMTP, y cada reintento lleva un token nuevo. **Residual de OW-046:** el presupuesto por usuario se cuenta con el bloqueo de la organización, así que dos peticiones simultáneas del mismo usuario en organizaciones distintas pueden pasarse del tope por una diferencia pequeña (el de la organización es exacto). **Baja de los destinatarios (OW-049):** quien recibe avisos de una organización puede cortarlos por su cuenta, sin sesión, desde cada email (confirmación, avisos y pruebas). Dos tokens derivados con la clave de huellas, sin guardarlos y con un propósito propio cada uno: `ous_` en el pie, para darse de baja y deshacerla, y `ouc_` en la URL de `List-Unsubscribe`, solo para darse de baja ([T-36](#54-notificaciones-tb4-tb5)). `OPTED_OUT` gana a la pertenencia, corta también las peticiones de confirmación, y no lo borra la purga: es una lista de supresión que dura lo que la organización, así que quitar la dirección y volver a añadirla no reabre los envíos. Cada destinatario recibe su propio mensaje con un solo `To`: deja de ver las direcciones de los demás. Las tres rutas son públicas y responden siempre el mismo `400 invalid-token`, con límite por IP (10 por minuto, 60 en el de un clic). El de un clic solo actúa con un `POST` y `List-Unsubscribe=One-Click`: un `GET` da `405`, y un antivirus o una vista previa que abre la URL no da de baja a nadie | 4 → 5 | Bajo |
| T-36 | D (de un destinatario) | El token `ouc_` de la URL de `List-Unsubscribe` queda en logs de proveedores de correo y de proxies, y quien lo lee da de baja a un destinatario que quiere los avisos | El token solo sirve para darse de baja: tiene un propósito propio y `resubscribe` lo rechaza con `400 invalid-token`, así que no se puede usar para volver a suscribir ni para confirmar. No da acceso a la organización ni a datos: no lee nada. Es un HMAC de 256 bits sobre el id de la confirmación, imposible de fabricar sin la clave de huellas. El token del pie (`ous_`), que sí deshace la baja, solo viaja en el cuerpo de una petición o en el fragmento del enlace, que no llega a ningún servidor. El destinatario puede deshacer la baja con su `ous_`, y la organización puede ver `optedOut` en la API del canal. Límite por IP de 60 por minuto en el de un clic | 5 | Bajo |
| T-37 | D | Quien tiene un token `ous_` válido (el destinatario, o quien reciba su email reenviado) alterna `unsubscribe` y `resubscribe` para llenar el audit log de la organización con `recipient.opted_out` y `recipient.opted_in` | Cada llamada que cambia el estado escribe una entrada, y la repetición idempotente (una baja sobre una baja, un alta sobre una dirección que no estaba dada de baja) no escribe nada, así que llenarlo exige alternar de verdad. `unsubscribe` y `resubscribe` comparten un límite de 10 por minuto por IP (`429 rate-limited`), pero la baja de un clic (`ouc_`, que el mismo destinatario tiene en el `List-Unsubscribe` de su email) tiene el suyo, de 60. Alternando el alta (`ous_`) con la baja de un clic salen hasta 10 altas y 10 bajas por minuto: unas 20 entradas por minuto y por IP. Las filas son pequeñas, el listado está paginado e indexado por organización, y la purga las borra a los 365 días. El token solo sirve para su propia confirmación: no abre otra dirección ni da acceso a nada más (T-36) | 5 | Bajo: con muchas IP el ritmo escala, pero necesita un `ous_` válido |

### 5.5 Base de datos y datos en reposo (TB3)

| ID | STRIDE | Amenaza | Control | Fase | Residual |
|---|---|---|---|---|---|
| T-40 | I | Acceso directo a PostgreSQL desde internet | Sin puerto publicado, solo red interna | 0 | Bajo |
| T-41 | I | Copias de seguridad o volúmenes expuestos | Secretos de terceros cifrados con la clave fuera de la base de datos, copias cifradas | 6 | Medio |
| T-42 | T | Un usuario de base de datos con privilegios excesivos | Usuario de la aplicación sin privilegios de superusuario. Las migraciones con un usuario propietario del esquema | 6 | Bajo |

### 5.6 Configuración, secretos y host (TB6)

| ID | STRIDE | Amenaza | Control | Fase | Residual |
|---|---|---|---|---|---|
| T-50 | I | Secretos en Git | gitleaks, push protection, `.gitignore` | 0 | Bajo |
| T-51 | I | Secretos en la imagen Docker (`ARG`, `ENV`, capas) | Solo en tiempo de ejecución, revisión del Dockerfile, Trivy | 0 | Bajo |
| T-52 | E | Escape o abuso del contenedor | No root, `cap_drop: ALL`, `no-new-privileges`, sistema de ficheros de solo lectura | 0 | Bajo |
| T-53 | E | Exposición del puerto de management | Puerto 8081 sin publicar, solo `health` e `info` expuestos | 0 | Bajo |
| T-54 | T | Configuración de pruebas activada en producción (`allowed-private-cidrs`) | Salvaguarda de arranque | 3 | Bajo |

### 5.7 Cadena de suministro (TB7)

| ID | STRIDE | Amenaza | Control | Fase | Residual |
|---|---|---|---|---|---|
| T-60 | T | Dependencia vulnerable | Dependabot y Trivy con la build fallando ante `CRITICAL` o `HIGH` corregibles | 0 | Medio (vulnerabilidades sin corrección) |
| T-61 | T | Acción de GitHub comprometida | Acciones fijadas por SHA y permisos mínimos del `GITHUB_TOKEN` | 0 | Bajo |
| T-62 | T | Imagen base comprometida o alterada | Digest fijado, imágenes oficiales, Trivy | 0 | Bajo |
| T-63 | E | Filtración de los secretos de despliegue en el pipeline | GitHub Environments con aprobación manual para producción, secretos solo en el job de despliegue | 6 | Bajo |

## 6. Casos de abuso de producto

| Caso | Mitigación |
|---|---|
| Crear cuentas en masa para multiplicar las cuotas | Rate limit del registro por IP. Verificación de email (Fase 5). Si hace falta, límites globales por IP de origen |
| Monitorizar una víctima desde muchas cuentas | Límite por host de destino: 10 checks en vuelo por host y por instancia, el resto se aplaza (OW-041). Gauge `opswatch_monitor_hosts_max_monitors` y evento `monitor.host_concentration` al pasar de 50 monitores. **Residual:** el límite es por nombre del host, no por IP ni por destino final tras las redirecciones; el atacante necesita muchos nombres, y eso lo acotan las cuotas, el intervalo mínimo y el registro con verificación y rate limit |
| Usar los webhooks para spam contra un endpoint de un tercero | Solo se disparan por incidentes: frecuencia baja por diseño. Endpoint de prueba con rate limit |
| Llenar el audit log de una organización alternando bajas y altas con un token `ous_` | Cada cambio de estado escribe una entrada y la repetición idempotente no escribe nada; límites por IP (el alta y la baja por enlace, 10 por minuto; la baja de un clic, 60: hasta unas 20 entradas por minuto y por IP); purga a los 365 días ([T-37](#54-notificaciones-tb4-tb5)) |
| Usar el endpoint de prueba de canales para enviar emails arbitrarios | 5 por minuto por canal, destinatarios limitados, contenido fijo y solo a destinatarios confirmados o miembros verificados (OW-046) |

## 7. Riesgos aceptados de forma explícita

| Riesgo | Por qué se acepta | Hasta cuándo |
|---|---|---|
| Access token válido hasta 15 min después de un logout | Es inherente a los JWT sin estado. El TTL corto lo acota | Permanente, salvo que se introduzca una lista de revocación |
| Rate limiting en memoria | Hay una sola instancia. Vale también para el límite de la API por usuario y para los permisos por host, que se multiplican por el número de instancias (OW-041) | Hasta que haya varias ([ADR-009](../adr/ADR-009-redis.md)) |
| Límite por host por nombre, no por IP ni por destino final tras las redirecciones | Contar por IP obligaría a resolver antes de reclamar, y la resolución vive en `egress`, dentro de la petición. Dos nombres hacia la misma IP son la misma vía de ataque que muchos nombres: las cuotas, el intervalo mínimo y el registro con verificación la acotan. El gauge de concentración también cuenta por nombre (OW-041) | Hasta que una medición real muestre abuso por esta vía |
| Sin MFA | Alcance de V1 | Sin fecha ([decisiones abiertas](../architecture/open-decisions.md)) |
| El presupuesto de confirmaciones por usuario puede pasarse por poco con peticiones simultáneas en organizaciones distintas | Se cuenta con el bloqueo de la organización, no con uno por usuario: añadirlo costaría un bloqueo más y un orden entre ellos para pasarse, como mucho, por unas pocas peticiones. El de la organización es exacto, y el tope por dirección (una cada 24 h) sigue valiendo | Permanente, salvo que un incidente lo justifique |
| Un aviso puede salir una vez a una dirección que se da de baja justo mientras el worker ya había leído los entregables | La comprobación es previa al envío y no está dentro de él, como en cualquier lista de supresión con lectura previa. Cerrarla exigiría retener un bloqueo durante el SMTP (T-33). La baja vale para todo lo que se envíe después | Permanente, salvo que un incidente lo justifique |

## 8. Revisión

| Momento | Qué se revisa |
|---|---|
| Fin de cada fase | Que los controles de esa fase existen y tienen tests. Se actualiza la columna "Fase" |
| Fase 5 | Revisión completa (OW-042), API scan de ZAP en CI contra la aplicación levantada con Compose y CodeQL |
| Fase 8 | Endpoints públicos anónimos (páginas de estado) |
| Fase 10 | Fronteras nuevas entre servicios (autenticación entre servicios, red de Monitoring) |
