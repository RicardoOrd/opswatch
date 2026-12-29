# Entornos, configuración y secretos

Estado: diseño inicial · Última revisión: 2026-12-28

## Perfiles

| Aspecto | `local` | `test` | `staging` | `production` |
|---|---|---|---|---|
| Uso | Desarrollo en la máquina | Tests automáticos | Preproducción pública en el VPS | Producción |
| Base de datos | PostgreSQL de Docker Compose | Testcontainers | PostgreSQL propio en el VPS | PostgreSQL propio en el VPS |
| Formato de logs | Texto legible con colores | Texto | JSON (ECS) | JSON (ECS) |
| Nivel de log de `io.github.ricardoord.opswatch` | `DEBUG` | `INFO` | `INFO` | `INFO` |
| Swagger UI | Sí | No | Sí | No |
| CORS | `http://localhost:4200` (`ng serve`, la interfaz en desarrollo) | — | Origen de staging | Vacío (mismo origen) |
| Fuente de los secretos | `.env` | Generados en el test | Docker secrets | Docker secrets |
| Claves JWT y de cifrado | De desarrollo, generadas por un script local | Generadas por test | Propias de staging | Propias de producción, **distintas** de staging |
| `egress.allowed-private-cidrs` | Vacío (o la red local si se prueba con un destino propio) | Loopback y la red de Testcontainers | **Vacío** | **Vacío. Obligatorio: la aplicación no arranca si no** |
| Email | Mailpit (profile `mail` de Compose) | GreenMail en los tests de entrega; `EmailSender` simulado en los demás | SMTP del proveedor (sandbox si existe) | SMTP del proveedor |
| bcrypt | Coste 12 | Coste 4 (velocidad de los tests) | Coste 12 | Coste 12 |
| Salvaguardas de arranque | Desactivadas | Desactivadas | Activadas | Activadas |

Los perfiles se activan con `SPRING_PROFILES_ACTIVE`. `staging` y `production` comparten casi toda la configuración: un fichero `application-deployed.yml` común y ficheros específicos con solo las diferencias, para que staging se parezca de verdad a producción.

## Dónde vive cada tipo de configuración

| Tipo | Dónde | Ejemplo |
|---|---|---|
| Valores por defecto seguros | `application.yml` (en Git) | Timeouts, límites, TTL |
| Diferencias por perfil | `application-<perfil>.yml` (en Git) | Formato de logs, Swagger |
| Datos del entorno sin secreto | Variables de entorno | URL de la base de datos, orígenes CORS, host SMTP |
| **Secretos** | `.env` en local (fuera de Git). **Docker secrets** en staging y producción | Contraseña de la base de datos, claves JWT, de cifrado y de huella, credenciales SMTP |

**Regla:** ni `application.yml` ni ningún fichero de Git contienen un secreto, **ni siquiera de desarrollo**. Los secretos de desarrollo se generan en local con `scripts/dev-keys.sh` y se guardan en `.env` y en `secrets/`, que están en `.gitignore`.

### Lectura de secretos en producción

```yaml
spring:
  config:
    import: "optional:configtree:/run/secrets/"
```

Cada fichero en `/run/secrets/` se convierte en una propiedad con el nombre del fichero. Por ejemplo, `/run/secrets/opswatch.security.jwt.private-key` pasa a ser `opswatch.security.jwt.private-key`. Ventajas frente a las variables de entorno: no aparecen en `docker inspect`, en `/proc/<pid>/environ` ni en volcados de entorno, y pueden tener permisos de fichero (0400).

### `.env` y perfil `local`

`.env.example` se versiona y documenta **qué** hay que definir, sin valores reales. `scripts/dev-keys.sh` crea `.env` a partir de él con una contraseña aleatoria:

```dotenv
POSTGRES_DB=opswatch
POSTGRES_USER=opswatch
POSTGRES_PASSWORD=change-me
POSTGRES_PORT=5432
```

Un solo juego de variables sirve a los dos lados:

- **Docker Compose** lee `.env` por sí mismo y crea la base de datos con esas credenciales.
- **La aplicación con el perfil `local`** lo importa como fuente de propiedades (`spring.config.import: optional:file:.env[.properties]`) y construye `spring.datasource.*` con `${POSTGRES_…}`. Así la contraseña no se duplica en variables `SPRING_DATASOURCE_*` que podrían desincronizarse.

Decisiones de OW-004:

- Las claves de un fichero importado **no** pasan por el *relaxed binding* de las variables de entorno: `SPRING_DATASOURCE_PASSWORD` en `.env` no se convierte en `spring.datasource.password`. Por eso `application-local.yml` mapea cada variable de forma explícita, y así lo harán las propiedades que lleguen después.
- La importación es opcional porque las variables también pueden llegar del entorno (el servicio `app` de Compose, OW-009), que tiene prioridad sobre el fichero. La contrapartida: sin `.env`, el placeholder queda sin resolver y el arranque falla con `password authentication failed`, no con un mensaje sobre `.env`. El README lo explica.
- Las claves JWT y de cifrado de desarrollo **no** van en `.env`: `dev-keys.sh` las deja en `secrets/` (`jwt-dev-private.pem`, `jwt-dev-public.pem`, `encryption-dev-key` y `fingerprint-dev-key`). El perfil `local` importa la carpeta con `optional:configtree:secrets/`, que convierte cada fichero en una propiedad con su nombre, y `application-local.yml` la asigna: `opswatch.security.jwt.private-key: ${jwt-dev-private.pem}` (OW-013). El servicio `app` de Compose monta `secrets/` en solo lectura. La clave de cifrado se conecta igual (OW-022): `opswatch.security.encryption.keys.0: ${encryption-dev-key}` y `active-key-id: 0`. En los despliegues, el Docker secret se llama `opswatch.security.encryption.keys.<id>` y `active-key-id` llega del entorno (`OPSWATCH_SECURITY_ENCRYPTION_ACTIVEKEYID`). La clave de la huella (OW-046) va igual: `fingerprint.key: ${fingerprint-dev-key}` en `application-local.yml`, y en los despliegues el Docker secret `opswatch.security.fingerprint.key`, que el `configtree` de `/run/secrets/` convierte en la propiedad del mismo nombre. `dev-keys.sh` crea cada fichero que falta y conserva los que ya existen, así que quien tenía `secrets/` de antes lo corre otra vez para crear `fingerprint-dev-key`.

### Gestor de secretos (futuro)

Con varios hosts o servicios, los ficheros de Docker secrets gestionados a mano dejan de escalar. Opciones: el vault del proveedor cloud, HashiCorp Vault o Infisical. Es una [decisión abierta](../architecture/open-decisions.md) hasta la Etapa 3.

## Catálogo de propiedades

**Fuente única de los valores configurables.** Si otro documento cita un valor distinto, manda este.

Los rangos de validación del dominio (intervalo de 30 a 3600 s, timeout de 1 a 30 s, umbrales de 1 a 10) **no** son configurables: son reglas del producto y están en el código y en los `CHECK` de la base de datos ([modelo de dominio](../architecture/domain-model.md#monitor)).

### Seguridad

| Propiedad | Por defecto | Notas |
|---|---|---|
| `opswatch.security.jwt.issuer` | — (obligatoria) | URL pública de la API. `https` en `staging` y `production`; `http://localhost:8080` en `local` |
| `opswatch.security.jwt.audience` | `opswatch-api` | |
| `opswatch.security.jwt.access-token-ttl` | `15m` | |
| `opswatch.security.jwt.private-key` | — (**secreto**) | PEM PKCS#8 RSA de 2048 bits como mínimo. La clave pública y el `kid` (huella RFC 7638) se derivan de ella |
| `opswatch.security.jwt.previous-public-key` | — | PEM X.509. Solo durante una rotación: la pública anterior, que sigue validando sus tokens hasta que caducan |
| `opswatch.security.refresh-token.ttl` | `14d` | |
| `opswatch.security.refresh-token.family-max-ttl` | `30d` | |
| `opswatch.security.refresh-token.cookie-name` | `opswatch_refresh` | |
| `opswatch.identity.tokens.verify-email-ttl` | `24h` | Vida del token de verificación de email (OW-037). Debe ser positiva |
| `opswatch.identity.tokens.reset-password-ttl` | `30m` | Vida del token de reset de contraseña (OW-047): corta, porque quien lo tiene puede quedarse con la cuenta. Debe ser positiva |
| `opswatch.security.password.bcrypt-strength` | `12` | `4` en `test` |
| `opswatch.security.encryption.keys.<id>` | — (**secreto**) | AES-256 en Base64 (32 bytes). `<id>` de 0 a 255: es el byte `keyId` de cada texto cifrado. Varias para rotar |
| `opswatch.security.encryption.active-key-id` | — | Clave con la que se cifra lo nuevo |
| `opswatch.security.fingerprint.key` | — (**secreto**, obligatoria en todo perfil) | 32 bytes en Base64 (`openssl rand -base64 32`). Clave del HMAC-SHA256 de `shared.crypto.Fingerprints`, con la que `notification` busca la confirmación de una dirección de email sin descifrar nada (OW-046). **No es una clave de cifrado** y no se reutiliza una como ella: mezclar propósitos, y rotar una cambiaría las huellas. En local, `secrets/fingerprint-dev-key` (`scripts/dev-keys.sh`); desplegada, el Docker secret `opswatch.security.fingerprint.key`; en los tests, `TestEncryptionKeys` genera una por JVM. **No rota en V1**: cambiarla cambia todas las huellas, y recalcularlas exigiría descifrar cada dirección guardada. Es una configuración obligatoria nueva de la v0.5.0: sin ella la aplicación no arranca |
| `opswatch.security.cors.allowed-origins` | vacío | Nunca `*`. `local` pone `http://localhost:4200`: es otro origen que la API y el proxy de `ng serve` no reescribe el `Origin`. La lista no es solo de CORS: `TrustedOrigins` la usa para aceptar `refresh` y `logout`. Con la interfaz servida por el jar (mismo origen) no hace falta |
| `opswatch.security.rate-limit.login-per-ip` | `10/1m` | Formato `<intentos>/<periodo>`. IPv6 por prefijo /64. Los límites de login, registro, refresh y verificación de email son `100000/1m` en `test`, porque los tests con MockMvc comparten 127.0.0.1; `AuthRateLimitIT` prueba estos |
| `opswatch.security.rate-limit.login-per-email` | `5/1m` | Email normalizado |
| `opswatch.security.rate-limit.register-per-ip` | `5/1h` | |
| `opswatch.security.rate-limit.refresh-per-ip` | `30/1m` | |
| `opswatch.security.rate-limit.verify-email-per-ip` | `10/1m` | Contra adivinar tokens de verificación (256 bits: no es viable, el límite frena el ruido). `100000/1m` en `test` |
| `opswatch.security.rate-limit.resend-verification-per-ip` | `5/1h` | `POST /auth/verify-email/resend`: contra llenar el buzón de un tercero y contra medir qué emails tienen cuenta (T-06). `100000/1h` en `test`; `AuthRateLimitIT` prueba el real (OW-037) |
| `opswatch.security.rate-limit.resend-verification-per-email` | `3/1h` | El mismo endpoint, por email normalizado y desde cualquier IP. `100000/1h` en `test` |
| `opswatch.security.rate-limit.password-reset-per-ip` | `5/1h` | `POST /auth/password-reset`: contra llenar el buzón de un tercero y contra medir qué emails tienen cuenta (T-06). `100000/1h` en `test`; `AuthRateLimitIT` prueba el real (OW-047) |
| `opswatch.security.rate-limit.password-reset-per-email` | `3/1h` | El mismo endpoint, por email normalizado y desde cualquier IP. `100000/1h` en `test` |
| `opswatch.security.rate-limit.password-reset-confirm-per-ip` | `10/1m` | `POST /auth/password-reset/confirm`, contra adivinar tokens (256 bits: no es viable, el límite frena el ruido). `100000/1m` en `test` |
| `opswatch.security.rate-limit.api-per-user` | `300/1m` | Toda petición con un JWT válido, por usuario (el `sub`): `ApiRateLimitFilter`, antes del controlador. Se suma a los límites propios de cada endpoint y va primero. Sin JWT no cuenta (OW-041). `100000/1m` en `test`, porque los tests con MockMvc de un mismo contexto reutilizan usuarios; `ApiRateLimitIT` prueba el real. Los límites viven en memoria: con varias instancias se multiplican por su número ([ADR-009](../adr/ADR-009-redis.md)) |
| `opswatch.security.rate-limit.password-change-per-user` | `5/15m` | Contra adivinar la contraseña actual con un access token robado. Por usuario, así que en `test` conserva su valor: cada test crea su usuario |

### Cuotas

| Propiedad | Por defecto |
|---|---|
| `opswatch.limits.organizations-per-user` | `5` |
| `opswatch.limits.members-per-organization` | `50` |
| `opswatch.limits.projects-per-organization` | `20` |
| `opswatch.limits.monitors-per-organization` | `50` |
| `opswatch.limits.channels-per-organization` | `10` |
| `opswatch.limits.recipients-per-channel` | `10` |

### Motor de monitoreo

| Propiedad | Por defecto | Notas |
|---|---|---|
| `opswatch.monitoring.engine.enabled` | `true` | `false` en instancias que solo sirven la API y en el perfil `test`: el contexto compartido de los tests haría peticiones reales por cada monitor que crean. Los tests del motor lo activan en su propio contexto (OW-026) |
| `opswatch.monitoring.engine.dispatch-interval` | `1s` | |
| `opswatch.monitoring.engine.max-concurrent-checks` | `200` | Tamaño del semáforo y del pool de conexiones HTTP |
| `opswatch.monitoring.engine.max-concurrent-per-host` | `10` | Checks en vuelo por host de destino y por instancia (OW-041). Entre 1 y `max-concurrent-checks`; si no, la aplicación no arranca. El host es el de la URL guardada, sin el puerto. Límite por nombre, no por IP: [detalle](../architecture/monitoring-engine.md#límite-por-host-de-destino) |
| `opswatch.monitoring.engine.host-defer` | `5s` | Cuánto se aplaza un monitor al que su host no da permiso (OW-041). Positivo. Nunca pasa de su siguiente check normal (`LEAST`) |
| `opswatch.monitoring.engine.host-concentration-warning` | `50` | Monitores programados contra un host a partir de los cuales sale el evento `monitor.host_concentration` (`WARN`, una vez al cruzar; `INFO` al bajar) (OW-041). Al menos 1. El gauge `opswatch_monitor_hosts_max_monitors` se recalcula cada minuto, solo con el motor activo |
| `opswatch.monitoring.engine.max-batch-size` | `500` | Máximo de monitores reclamados por ciclo |
| `opswatch.monitoring.engine.max-redirects` | `5` | |
| `opswatch.monitoring.engine.deadline-grace` | `200ms` | Margen sobre `timeoutMs` para cortar la petición |
| `opswatch.monitoring.engine.overdue-threshold` | `5s` | Cuánto tiene que llevar vencido un monitor para contar en `opswatch_monitor_checks_overdue`, que se recalcula cada 15 s (OW-030) |
| `opswatch.monitoring.engine.shutdown-grace` | `5s` | En el apagado, lo que se espera a los checks en vuelo después del deadline más lejano de ellos. Lo que siga en vuelo se abandona sin guardar su resultado (OW-026) |
| `opswatch.monitoring.engine.user-agent` | `OpsWatch-Monitor/<versión del pom> (+https://github.com/RicardoOrd/opswatch)` | En `application.yml`: Maven pone la versión al copiar los recursos. No puede quedar vacío |
| `opswatch.monitoring.suspension.enabled` | `true` | Activa `SuspendedMonitorsJob`, que pausa los monitores de las cuentas deshabilitadas y de las organizaciones sin `OWNER` activo (OW-061, [detalle](../architecture/monitoring-engine.md#suspensión-de-las-cuentas-deshabilitadas)). `false` en el perfil `test` (pausaría, a mitad de otro test, los monitores de las cuentas que ese test deshabilita en la base compartida) y en todo contexto de test sin ese perfil. Es independiente del motor: con `engine.enabled=false` y el job activo, la instancia sigue pausando. Corre en cada instancia que lo tenga activo; dos a la vez no se pisan |
| `opswatch.monitoring.suspension.interval` | `30s` | Cada cuánto corre (`fixedRate`, no `fixedDelay`: [por qué](../architecture/monitoring-engine.md#suspensión-de-las-cuentas-deshabilitadas)). Con ninguna cuenta deshabilitada, cada vuelta es una consulta. Es el tiempo hasta la pausa: baja el valor para acortarlo, sube el coste en consultas |

### Egress

| Propiedad | Por defecto | Notas |
|---|---|---|
| `opswatch.egress.allowed-private-cidrs` | vacío | **Prohibida en `production`.** Nunca abre la metadata cloud ([SSRF](../security/ssrf-protection.md#4-configuración-para-pruebas-y-benchmarks)) |
| `opswatch.egress.save-resolution-timeout` | `2s` | Plazo de la resolución DNS al guardar un monitor. Si vence, la URL se admite y decide la capa 2 |
| `opswatch.egress.max-response-header-line` | `8KB` | |
| `opswatch.egress.max-response-headers` | `100` | |

### Notificaciones

| Propiedad | Por defecto |
|---|---|
| `opswatch.notification.delivery.enabled` | `true`. `false` en el perfil `test` (el contexto compartido enviaría las entregas de los demás tests) y en una instancia que solo sirva la API. Sin worker no hay `EmailSender`; el transporte de email sí existe en toda instancia ([Correo](#correo), OW-037) |
| `opswatch.notification.delivery.poll-interval` | `5s` |
| `opswatch.notification.delivery.batch-size` | `50` |
| `opswatch.notification.delivery.max-attempts` | `6` |
| `opswatch.notification.delivery.backoff` | `0s,30s,2m,10m,30m,1h`. La espera antes de cada intento, también del primero: tantas como `max-attempts`, o el arranque falla |
| `opswatch.notification.delivery.lease` | `5m`. Lo que una entrega reclamada queda apartada mientras se envía. Más que cualquier envío con sus timeouts de SMTP: al vencer, otro worker puede repetirla (OW-036) |
| `opswatch.notification.webhook.timeout` | `5s`, sobre el envío entero: conectar, TLS, enviar y recibir el código. Un receptor más lento es un intento fallido (T-33, OW-043) |
| `opswatch.notification.webhook.user-agent` | `OpsWatch-Webhook/<versión del pom> (+https://github.com/RicardoOrd/opswatch)`. En `application.yml`: Maven pone la versión al copiar los recursos. No puede quedar vacío (OW-043) |
| `opswatch.notification.test.rate-limit` | `5/1m` por canal |

### Correo

El transporte SMTP es de `shared.mail` y existe en **toda** instancia, con o sin el worker de entregas: el registro y los emails de cuenta lo usan (OW-037). Las plantillas son de cada módulo.

| Propiedad | Por defecto |
|---|---|
| `opswatch.mail.from` | Sin valor por defecto: **obligatoria en todos los entornos** (OW-037). Admite nombre (`OpsWatch <alerts@example.com>`). `local` y `test` usan `OpsWatch <alerts@opswatch.test>`. En `staging` y `production`, sin ella la aplicación no arranca |
| `opswatch.web.base-url` | Vacía. La URL pública del cliente web, para los enlaces de los emails de cuenta y de invitación (`<base-url>/verify-email#token=…`, `<base-url>/reset-password#token=…`, `<base-url>/invitations/accept#token=…`). Vacía, el email no lleva enlace y explica cómo usar el token. `local` la pone en `http://localhost:8080`, donde el jar sirve la interfaz (OW-051), así que los enlaces de Mailpit se abren. `http` o `https`, sin query ni fragmento (la barra final se quita) (`WebProperties`, en `shared.web`: la leen los módulos que escriben emails con enlaces); si no, la aplicación no arranca. En `staging` y `production`, si está puesta, empieza por `https://` |
| `opswatch.api.base-url` | Vacía. La URL pública de la **API** (no la del cliente web), con la que los avisos, las pruebas y el email de confirmación arman la cabecera `List-Unsubscribe` de RFC 8058: `<{api-base-url}/api/v1/notification-recipients/one-click-unsubscribe?token=ouc_…>` y `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (OW-049). Vacía, esos emails no llevan las cabeceras y el pie de baja sigue funcionando. Mismas reglas que `opswatch.web.base-url`: `http` o `https`, sin query ni fragmento, la barra final se quita; si no, no arranca. En `staging` y `production`, si está puesta, empieza por `https://` (RFC 8058 lo exige). `local` la pone en `http://localhost:8080`. Con ella puesta, el relé SMTP debe firmar las cabeceras con DKIM: [guía](../api/email-notices.md#para-quien-opera-el-correo) |
| `spring.mail.*` | Según el entorno (host, puerto, usuario, contraseña **secreta**, STARTTLS). En `local`, el Mailpit de Compose (`localhost:1025`; el servicio `app` usa `SPRING_MAIL_HOST=mailpit`) |
| `spring.mail.properties.mail.smtp.connectiontimeout`, `timeout`, `writetimeout` | `5000`, `10000` y `10000` ms. Jakarta Mail espera sin límite si no se fijan (T-33, OW-036) |
| `spring.mail.properties.mail.smtp.auth`, `starttls.enable`, `starttls.required` | `true` los tres en `staging` y `production` (`application-deployed.yml`, OW-056): el servidor SMTP tiene que autenticar y ofrecer STARTTLS, o el envío falla sin mandar las credenciales ni el mensaje. En `local` y `test` no están puestos (Mailpit y GreenMail no usan TLS ni usuario). El escaneo de ZAP arranca con `staging` contra Mailpit y los pone en `false` por entorno en `compose.zap.yml` (`SPRING_MAIL_PROPERTIES_MAIL_SMTP_AUTH` y sus dos hermanas). Los timeouts de la fila anterior siguen valiendo: Spring fusiona el mapa de todos los ficheros. En `production`, además, `starttls.required` en `false` impide arrancar ([salvaguardas](#salvaguardas-de-arranque)) |
| `management.health.mail.enabled` | `false`: un SMTP caído no tiene que tumbar la readiness, las entregas lo reintentan (OW-036) |

### Invitaciones

Invitaciones a una organización (OW-038, `InvitationProperties`). El email que mandan usa el transporte de [Correo](#correo).

| Propiedad | Por defecto | Notas |
|---|---|---|
| `opswatch.organization.invitations.ttl` | `7d` | Cuánto vale una invitación desde que se crea o se reenvía. Debe ser positiva, o la aplicación no arranca |
| `opswatch.organization.invitations.rate-limit-per-organization` | `20/1h` | Crear y reenviar, juntos, por organización: contra usar las invitaciones para mandar emails a terceros (T-35). `100000/1h` en `test`; `InvitationRateLimitIT` prueba el real |
| `opswatch.organization.invitations.rate-limit-per-user` | `20/1h` | Lo mismo por quien invita. Con 5 organizaciones por usuario, el límite por organización solo dejaba 100 emails por hora a una cuenta. Una petición debe caber en los dos. `100000/1h` en `test` |
| `opswatch.organization.invitations.retention` | `30d` | Cuánto se conserva una invitación después de caducar, aceptarse o revocarse. Lo borra `InvitationPurgeJob` con `opswatch.retention.cron`, en lotes de 1000 (fijo). No puede ser negativa |

El límite de 50 miembros (`opswatch.limits.members-per-organization`) cuenta también las invitaciones pendientes sin caducar.

### Destinatarios de email

Confirmación de los destinatarios de los canales de email (OW-046, `RecipientProperties`, T-35). El email que mandan usa el transporte de [Correo](#correo), y el enlace, `opswatch.web.base-url`. La clave de la huella está en [Seguridad](#seguridad).

| Propiedad | Por defecto | Notas |
|---|---|---|
| `opswatch.notification.recipients.ttl` | `7d` | Cuánto vale el token del email de confirmación de un destinatario desde que se envía (OW-046). Debe ser positiva, o la aplicación no arranca |
| `opswatch.notification.recipients.request-interval` | `24h` | Lo menos que pasa entre dos peticiones de confirmación de la misma dirección en la misma organización, y cuánto se conserva una dirección que ningún canal usa antes de que la purga la borre. Debe ser positiva y no menor que el periodo de los dos presupuestos de abajo, o no arranca |
| `opswatch.notification.recipients.rate-limit-per-organization` | `20/1h` | Peticiones de confirmación por organización, compartidas por crear un canal, cambiar sus destinatarios y reenviar: contra usar los canales para mandar emails a terceros (T-35). Se cuenta en la base. `100000/1h` en `test`; `RecipientConfirmationRateLimitIT` prueba el real |
| `opswatch.notification.recipients.rate-limit-per-user` | `20/1h` | Lo mismo por quien pide: sin él, quien está en varias organizaciones multiplicaría el de una. Una petición debe caber en los dos. `100000/1h` en `test` |
| `opswatch.notification.recipients.confirm-per-ip` | `10/1m` | Intentos de `POST /api/v1/notification-recipients/confirm` por IP (el endpoint es público; IPv6 por prefijo /64). `100000/1m` en `test` |
| `opswatch.notification.recipients.unsubscribe-per-ip` | `10/1m` | Intentos de `POST …/unsubscribe` y `POST …/resubscribe` por IP, compartidos entre los dos, como `confirm` (OW-049). Los tokens tienen 256 bits de HMAC: el límite frena el abuso, no la fuerza bruta. `100000/1m` en `test` |
| `opswatch.notification.recipients.one-click-per-ip` | `60/1m` | Intentos de `POST …/one-click-unsubscribe` por IP (OW-049). Ese `POST` lo hace el servidor del proveedor de correo, desde pocas IP compartidas por muchos lectores: con 10 por minuto se perderían bajas legítimas. 60 deja pasar ese tráfico y sigue frenando a quien pruebe tokens a mano. `100000/1m` en `test` |

Un canal de email solo envía a una dirección confirmada o de un miembro con el email verificado, y nunca a una dada de baja: [endpoints](../api/endpoints-v1.md#canales-de-notificación-notification) y [modelo de dominio](../architecture/domain-model.md#recipientconfirmation).

### Eventos

| Propiedad | Por defecto | Notas |
|---|---|---|
| `opswatch.events.incomplete-check-interval` | `30s` | Cada cuánto se recalcula `opswatch_event_publications_incomplete` |
| `opswatch.events.incomplete-alert-after` | `15m` | Una publicación pendiente durante más tiempo produce un `WARN` en cada comprobación |
| `opswatch.events.retry.enabled` | `true` | `false` en el perfil `test` (el contexto compartido marcaría y reenviaría las publicaciones que dejan otros tests) y en `ApplicationStartupIT` |
| `opswatch.events.retry.interval` | `1m` | Cada cuánto corre `EventPublicationRetryJob` ([reintento](../architecture/events.md#4-semántica-transaccional)) |
| `opswatch.events.retry.backoff` | `1m,5m,30m,2h` | Lo que espera una publicación `FAILED` antes del intento siguiente: la primera tras el intento original, la segunda tras el primer reintento y así; la última vale para los que sigan |
| `opswatch.events.retry.max-attempts` | `5` | Intentos en total, el original incluido (`completion_attempts`): cuatro reintentos. Con 5 se queda para el operador |
| `opswatch.events.retry.stale-after` | `5m` | OW-048. Una publicación `PUBLISHED`, `PROCESSING` o `RESUBMITTED` cuyo intento en curso (`last_resubmission_date`) empezó hace más que esto pasa a `FAILED` al empezar un turno del job, y se reenvía según sus esperas. Tiene que ser más de diez veces lo que tarda el listener más lento, un email SMTP de unos 25 s con sus timeouts. Debe ser positiva: con cero o negativa la aplicación no arranca. [Detalle](../architecture/events.md#4-semántica-transaccional) |
| `opswatch.events.retry.batch-size` | `500` | Cuántas `FAILED` (las más antiguas) mira cada ejecución. Las que agotaron los intentos cuentan: con más que este número, las nuevas no se reintentan |

### Retención

| Propiedad | Por defecto |
|---|---|
| `opswatch.retention.checks` | `30d` (`CheckRetentionJob`, OW-029: los checks más antiguos se borran; la ventana más larga de las estadísticas mide lo mismo) |
| `opswatch.retention.deliveries` | `90d` |
| `opswatch.retention.audit-log` | `365d` (`AuditLogRetentionJob`, OW-040: borra las entradas del audit log con más antigüedad, por `occurred_at`. Cero o negativo se rechaza al arrancar (`must be positive`). El valor por defecto está en `@DefaultValue` de `AuditLogRetentionProperties`, no en `application.yml`, como las demás retenciones) |
| `opswatch.retention.refresh-tokens-grace` | `7d` |
| `opswatch.retention.account-tokens-grace` | `7d` (`AccountTokenPurgeJob`, OW-037: borra los tokens de cuenta usados o caducados hace más; uno sustituido por otro cuenta como caducado) |
| `opswatch.retention.event-publications` | `7d` (solo el archivo de publicaciones completadas) |
| `opswatch.retention.batch-size` | `10000` (filas por transacción, en todas las purgas) |
| `opswatch.retention.cron` | `0 30 3 * * *` (03:30 UTC, todas las purgas) |

### API

| Propiedad | Por defecto |
|---|---|
| `opswatch.api.problem-base-uri` | URL de `docs/api/api-guidelines.md` en el repositorio |
| `opswatch.api.docs-public` | `false` | Permite Swagger UI en `production` de forma explícita |
| `opswatch.api.default-page-size` | `20` |
| `opswatch.api.max-page-size` | `100` |

### Spring y librerías (valores fijados)

| Propiedad | Valor | Motivo |
|---|---|---|
| `spring.jpa.open-in-view` | `false` | Ninguna conexión retenida fuera de las transacciones |
| `spring.jpa.hibernate.ddl-auto` | `validate` | Solo Flyway cambia el esquema |
| `spring.jpa.properties.hibernate.jdbc.time_zone` | `UTC` | |
| `spring.flyway.clean-disabled` | `true` | |
| `spring.jackson.deserialization.fail-on-unknown-properties` | `true` | Evita el mass assignment silencioso |
| `spring.web.locale` / `spring.web.locale-resolver` | `en` / `fixed` | Los mensajes de la API (incluidos los de validación) salen siempre en inglés, sea cual sea el idioma del servidor o del cliente |
| `spring.mvc.problemdetails.enabled` | No se usa | `ProblemDetailsHandler` sustituye al manejador de Problem Details de Spring Boot, que se desactiva solo al existir otro `ResponseEntityExceptionHandler` |
| `server.shutdown` | `graceful` | |
| `spring.lifecycle.timeout-per-shutdown-phase` | `35s` | |
| `server.forward-headers-strategy` | `native` en `staging` y `production` | Tomcat acepta `X-Forwarded-*` solo de los proxies de `internal-proxies`. `framework` lo aceptaría de cualquier cliente |
| `server.tomcat.remoteip.internal-proxies` | — (obligatoria en `staging` y `production`) | El gateway de la red `edge` del entorno, en notación CIDR (`172.30.61.1/32`): es como la aplicación ve al Caddy del servidor; sin `/`, Tomcat lo lee como una regex. Llega del entorno (`SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES`, de `DEPLOY_EDGE_GATEWAY`). El valor por defecto de Tomcat acepta cualquier dirección privada. Cualquier proceso del propio servidor llega con esa IP ([T-58](../security/threat-model.md#56-configuración-secretos-y-host-tb6)) |
| `management.server.port` | `8081` | Separado de la API |
| `management.endpoints.web.exposure.include` | `health,info,prometheus` | Nada más |
| `/actuator/info` | `{"build":{"artifact":"opswatch","version":"<versión del pom>"}}` | Sale del `build-info` del plugin de Spring Boot (OW-056), en el puerto de management. Sin grupo, nombre ni hora de build: el jar sigue siendo reproducible (`project.build.outputTimestamp`). Solo en el puerto de management, que no se publica: el puerto de la API no lo sirve |
| `management.endpoint.health.probes.enabled` | `true` | `liveness` y `readiness` |
| `spring.modulith.events.republish-outstanding-events-on-restart` | `false` | `true` desde OW-034 hasta OW-048. Un arranque no reenvía nada: todo reenvío pasa por `EventPublicationRetryJob`, con sus esperas, `max-attempts` y lock ([eventos](../architecture/events.md#4-semántica-transaccional)) |
| `spring.modulith.events.completion-mode` | `archive` | Las completadas pasan a `event_publication_archive`; las pendientes nunca se borran |
| `spring.modulith.events.jdbc.schema-initialization.enabled` | `false` | Flyway es el dueño del esquema |
| `spring.threads.virtual.enabled` | `true` | Virtual threads para Tomcat, `@Async` y `@Scheduled` (decidido en OW-006). Con Java 25 no hay pinning por `synchronized` y el modelo coincide con el del motor. Una petición bloqueada espera una conexión del pool de Hikari en lugar de agotar hilos, y esa espera se ve en `hikaricp_connections_pending` |

## Variables del paquete de despliegue

`deploy/env/staging.env` y `deploy/env/prod.env` los copia `install.sh` a `/opt/opswatch/<entorno>/opswatch.env`. No llevan secretos (esos son ficheros de `/etc/opswatch/<entorno>/secrets/`). `deploy/compose.yml` las lee; las marcadas «obligatoria» hacen que Compose no arranque si faltan. Contexto: [Docker, producción](docker.md#producción).

| Variable | Producción | Staging | Qué es |
|---|---|---|---|
| `DEPLOY_ENV` | `prod` | `staging` | Nombre del entorno; da el del proyecto de Compose (`opswatch-<entorno>`) y de sus redes. Obligatoria |
| `DEPLOY_PROFILE` | `production` | `staging` | Perfil de Spring |
| `DEPLOY_DOMAIN` | un dominio | otro dominio | El dominio del entorno: las URL de la aplicación, el emisor del JWT y el sitio del Caddy del servidor (`caddy-site.sh` lo lee de aquí). Tienen que ser distintos |
| `DEPLOY_EDGE_SUBNET` | `172.30.61.0/24` | `172.30.62.0/24` | La red `edge`, con salida a internet |
| `DEPLOY_EDGE_GATEWAY` | `172.30.61.1` | `172.30.62.1` | El gateway de `edge`: es el proxy de confianza (`SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES`, con `/32`). **Nueva en OW-063**, en lugar de `DEPLOY_CADDY_IP` |
| `DEPLOY_APP_IP` | `172.30.61.2` | `172.30.62.2` | La IP fija de la aplicación en `edge`, a la que llega el Caddy del servidor (`deploy/caddy/opswatch.caddy` la tiene escrita: si la cambias, cámbiala allí). **Nueva en OW-063** |
| `DEPLOY_EDGE_DYNAMIC_RANGE` | `172.30.61.128/25` | `172.30.62.128/25` | Lo que Compose reparte solo en `edge`: la `.2` queda libre para la aplicación |
| `DEPLOY_DATA_SUBNET` | `172.30.63.0/24` | `172.30.64.0/24` | La red `data`, interna |
| `DEPLOY_SECRETS_DIR` | `/etc/opswatch/prod/secrets` | `/etc/opswatch/staging/secrets` | Dónde están los secretos |
| `DEPLOY_APP_MEMORY` y `DEPLOY_APP_CPUS` | `1g` y `1` | `768m` y `0.5` | Topes de la aplicación. `DEPLOY_APP_CPUS` es obligatoria |
| `DEPLOY_DB_MEMORY` y `DEPLOY_DB_CPUS` | `512m` y `0.5` | `256m` y `0.25` | Topes de PostgreSQL. `DEPLOY_DB_CPUS` es **nueva en OW-063** y obligatoria |
| `DEPLOY_DB_SHARED_BUFFERS` | `128MB` | `64MB` | `shared_buffers` de PostgreSQL |
| `SPRING_MAIL_HOST`, `SPRING_MAIL_PORT`, `SPRING_MAIL_USERNAME` y `OPSWATCH_MAIL_FROM` | | | El SMTP (Resend, puerto 2587) y el remitente. La contraseña es el secreto `spring.mail.password` |

**Quitadas en OW-063**, con el contenedor de Caddy de OpsWatch: `DEPLOY_CADDY_IP` (la IP del Caddy en `edge`) y todo `deploy/env/caddy.env` (`DEPLOY_PROD_DOMAIN`, `DEPLOY_STAGING_DOMAIN`, `CADDY_GLOBAL_OPTIONS` y `CADDY_STAGING_KEY_FILE`). Los dominios son los `DEPLOY_DOMAIN` de cada entorno, y la clave de staging está siempre en `/etc/opswatch/caddy/staging-key`. Las opciones globales de Caddy son del servidor.

Para el vigilante, el script y las pruebas hay otras variables (`OPSWATCH_PREFIX`, `OPSWATCH_ETC`, `OPSWATCH_BACKUPS`, `OPSWATCH_CADDY_DIR`, `OPSWATCH_RUN`…): son para pruebas y no se tocan en un servidor. Están en la cabecera de cada script.

## Salvaguardas de arranque

Con el perfil `staging` o `production`, la aplicación falla al arrancar si:

- falta cualquier propiedad marcada como secreto u obligatoria;
- `opswatch.egress.allowed-private-cidrs` no está vacío (solo en `production`);
- `opswatch.security.cors.allowed-origins` contiene `*`;
- `spring.jpa.hibernate.ddl-auto` no es `validate` ni `none`;
- `spring.flyway.clean-disabled` es `false`;
- `opswatch.security.password.bcrypt-strength` es menor que 12 (el coste 4 del perfil `test` nunca llega a un despliegue);
- `opswatch.security.jwt.issuer` no es una URL `https`;
- `server.forward-headers-strategy` no es `native`, o `server.tomcat.remoteip.internal-proxies` no es un CIDR: sin ellos, el rate limiting vería una IP que el cliente puede elegir;
- falta `spring.mail.host` u `opswatch.mail.from`: cada instancia envía emails (OW-037);
- `opswatch.web.base-url` está puesta y no empieza por `https://`: el enlace de un email de cuenta o de invitación lleva un token;
- `opswatch.api.base-url` está puesta y no empieza por `https://`: RFC 8058 exige HTTPS para el `POST` de un clic de `List-Unsubscribe` (OW-049);
- `spring.mail.properties.mail.smtp.starttls.required` no es `true` (solo en `production`; `staging` lo admite porque el escaneo de ZAP envía a un Mailpit sin TLS): sin STARTTLS obligatorio, las credenciales SMTP y los emails podrían viajar en claro (OW-056);
- Swagger UI está activado en `production` sin la propiedad explícita que lo permite (`opswatch.api.docs-public=true`).

En **cualquier** perfil, también en `local`, la aplicación no arranca sin `opswatch.security.jwt.private-key` ni `opswatch.security.jwt.issuer`, ni con una clave RSA de menos de 2048 bits (validación de `JwtProperties` y `JwtKeys`, OW-013). Lo mismo con la clave de cifrado (OW-022): sin la clave de `opswatch.security.encryption.active-key-id`, con una clave que no mida 32 bytes o con un id fuera de 0 a 255, no arranca. El mensaje nombra la propiedad, nunca la clave. Se comprueba al construir `SecretCipher` y no al enlazar las propiedades: un fallo de enlace lo informa Spring Boot con el valor de la última propiedad enlazada, que sería una clave. Y con la de la huella (OW-046): sin `opswatch.security.fingerprint.key` o con una que no sea Base64 de 32 bytes no arranca, con el mismo mensaje sin la clave y la misma comprobación al construir `Fingerprints`. La validan el constructor y no un guardarraíl de despliegue, así que cubre todos los perfiles.

### Por qué no se comprueba la huella de una clave de desarrollo

Hasta el 2026-10-03 esta lista incluía rechazar "una clave de desarrollo conocida (huella comprobada)". Nunca se implementó, y no se implementará: no existe ninguna clave de desarrollo conocida que reconocer. Una lista de huellas solo protege contra claves que se distribuyen con el código (versionadas, dentro de una imagen o publicadas en la documentación), y el proyecto impide que exista ninguna:

- `scripts/dev-keys.sh` genera las claves en cada máquina con el generador aleatorio de `openssl`: no hay dos iguales;
- `secrets/` está en `.gitignore`, y gitleaks (`secrets-scan`, check obligatorio de `main`) rechaza un secreto versionado;
- `.dockerignore` es una lista de permitidos: `secrets/` no puede acabar en una capa de la imagen;
- los tests generan las suyas en cada JVM (`TestJwtKeys`, `TestEncryptionKeys`).

Fijar unas claves de desarrollo para poder reconocerlas sería peor: serían públicas. El riesgo que queda, alguien que copia sus claves locales al servidor, no se detecta desde la aplicación, sino en el despliegue: las claves de `staging` y `production` se generan en el propio servidor, por separado en cada entorno, y nunca se copian de `secrets/` (runbook de la [Fase 6](../roadmap/roadmap.md#fase-6-despliegue-y-cd--100-v1)).

Cada regla tiene su test ([testing](../testing/testing-strategy.md#pruebas-de-seguridad)).
