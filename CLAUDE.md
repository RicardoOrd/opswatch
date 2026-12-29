# OpsWatch

Monolito modular (Spring Boot, Spring Modulith, PostgreSQL, Java 25) que vigila monitores HTTP y abre incidentes. Paquete raíz: `io.github.ricardoord.opswatch`. Mapa de la documentación: [docs/README.md](docs/README.md). Estándares de código: [docs/development/code-standards.md](docs/development/code-standards.md). Código y comentarios en inglés; documentación en español.

## Comandos

El `JAVA_HOME` de usuario apunta a un JDK 17 que necesita otro proyecto. Sin cambiarlo, `./mvnw` falla en el Enforcer con «requires Java 25». En Git Bash, en cada sesión:

```bash
export JAVA_HOME="/c/Program Files/Eclipse Adoptium/jdk-25.0.4.101-hotspot"
./mvnw -B verify          # unitarios (*Test), integración (*IT), Spotless, límites de Modulith, JaCoCo y el frontend
./mvnw -B spotless:apply  # antes de cada commit
./mvnw -B test            # solo unitarios, sin Docker (con el frontend, que sí corre)
./mvnw -B verify -Dfrontend.skip   # sin Node ni interfaz: el jar sale sin ella y arranca igual
```

- Los `*IT` los ejecuta failsafe en `verify` y usan Testcontainers: necesitan Docker. Docker Desktop a veces no arranca solo; el síntoma es `open //./pipe/dockerDesktopLinuxEngine`. Ejecuta `docker version` antes de lanzar los IT.
- `-Xlint:all -Werror`: un warning del compilador rompe el build.

### Frontend (`frontend/`)

- `frontend-maven-plugin` instala Node 26.15.1 en `frontend/node` (hace falta red; está en `.gitignore`) y corre `npm ci`, `api:check`, `lint`, el build hacia `target/classes/static` y los tests de Vitest. `-Dfrontend.skip` salta todo. `-DskipTests` y `-Dmaven.test.skip=true` saltan las comprobaciones, **no el build**: sin él, el jar no lleva interfaz.
- Los scripts de npm se lanzan desde `frontend/`: `api:generate`, `api:check`, `icons:generate`, `lint`, `test`, `build` y `start`. Con el Node del sistema o con el de fnm. En Git Bash, `fnm exec -- npm` falla con «program not found»: pon el Node en el `PATH` a mano.

```bash
export PATH="$HOME/AppData/Roaming/fnm/node-versions/v26.15.1/installation:$PATH"
cd frontend && npm run lint && npm run test
```

- `ng serve` con proxy: `docker compose up -d --wait postgres`, la aplicación con el perfil `local` y `npm start` en `frontend/`. La interfaz queda en `http://localhost:4200` y `proxy.conf.json` manda `/api` a `:8080`. `local` ya admite el origen 4200 en CORS. Con el jar, la interfaz sale en `http://localhost:8080`.

### Arrancar en local

```bash
docker compose up -d --wait postgres
bash scripts/dev-keys.sh                # crea .env y secrets/, y solo lo que falta
./mvnw -B -DskipTests package           # genera target/opswatch.jar
java -jar target/opswatch.jar --spring.profiles.active=local   # con el JDK 25
```

- Desde la raíz del repo: ahí se leen `.env` y `secrets/`.
- Sin las claves JWT (`opswatch.security.jwt.*`), las de cifrado (`opswatch.security.encryption.*`) y la de la huella de los destinatarios (`opswatch.security.fingerprint.key`, OW-046) la aplicación no arranca en ningún perfil. Síntoma: `Could not resolve placeholder 'jwt-dev-private.pem'`; se arregla con `dev-keys.sh`.
- Sin `secrets/fingerprint-dev-key` tampoco arranca (`Could not resolve placeholder 'fingerprint-dev-key'`). Quien ya tenía `secrets/` de antes de OW-046 debe volver a correr `dev-keys.sh`: crea la que falta y conserva las demás.
- Emails: `docker compose --profile mail up -d mailpit` y se leen en `http://localhost:8025`. El perfil `local` envía a `localhost:1025`.
- Perfiles y propiedades: [docs/devops/environments.md](docs/devops/environments.md).

## Flujo de trabajo

- [docs/roadmap/backlog.md](docs/roadmap/backlog.md) es la fuente única de las issues (OW-NNN). Una issue, una rama `feat/ow-NNN-<slug>`, un PR.
- Al terminar una issue, su entrada pasa a **Hecha** con las tareas marcadas, en el mismo PR. La documentación afectada se actualiza en ese PR.
- Las issues de GitHub no se editan a mano: `node scripts/sync-issues.mjs` simula y `--run` aplica. De OW-001 a OW-044, número de issue = OW + 1; OW-046 es la #106 y OW-047 la #107; desde ellas ya no se cumple la regla.
- Commits en Conventional Commits, en español, con el módulo como scope y la issue al final: `feat(identity): rechazo de contraseñas comunes (OW-039)`. El squash añade el número del PR. Mira `git log` para el resto de tipos (`docs:`, `chore(deps):`, `chore(release):`).
- `main` exige los checks `build`, `e2e`, `secrets-scan`, `image`, `CodeQL` y `openapi-diff`, y la rama al día con `main` ([CI/CD](docs/devops/ci-cd.md)). Merge por squash.
- Nada se describe como implementado si no está en `main`: el README separa Implemented y Planned.
- Ninguna tecnología nueva entra sin un ADR con un disparador medible ([docs/adr/README.md](docs/adr/README.md)).
- Las versiones (dependencias, releases) se preguntan antes de decidirlas.

## Trampas de tests

Estrategia general: [docs/testing/testing-strategy.md](docs/testing/testing-strategy.md).

- **Matriz de autorización.** `EndpointAuthorizationMatrixIT` tiene un test de completitud: todo endpoint nuevo necesita su fila y una petición válida, o el build falla. Cómo se añaden: [testing-strategy](docs/testing/testing-strategy.md#cómo-añadir-un-endpoint-a-la-matriz-de-autorización).
- **Contextos sin el perfil `test`** (como `ApplicationStartupIT`) deben poner `opswatch.monitoring.engine.enabled=false`, `opswatch.monitoring.suspension.enabled=false`, `opswatch.notification.delivery.enabled=false` y `opswatch.events.retry.enabled=false`. Si no, el motor, el job de monitores suspendidos (pausaría los de las cuentas que otros tests dejan deshabilitadas), el worker y el reintento de publicaciones corren en segundo plano contra la base compartida. El perfil `test` ya los desactiva.
- **Emails en los IT.**
  - `@IntegrationTest` trae `TestMailServer`, un GreenMail por JVM, así que cada registro manda un email de verificación. Léelo con `TestMailServer.awaitMessageTo(email, timeout)` y saca el token con `TestEmails.verificationToken`.
  - Una cuenta que solo tiene que iniciar sesión se crea con `TestAccounts.registerVerified`.
  - Un test que emite su propio token debe esperar antes el email del registro. Si no, el listener emite otro token después y el del test deja de valer.
  - Una cuenta registrada por la API puede recibir el email de verificación aunque `registerVerified` la marque como verificada: depende de si el listener corre antes o después de la marca. Lee el email que buscas por asunto (`TestMailServer.messagesTo(email, asunto)`), no el primero que llegó.
- **El reloj de Postgres no es el de la JVM.** El del contenedor va por detrás del de Windows. No compares `now()` de la base con un instante que la aplicación escribió con su `Clock`: compara valores que salgan del mismo reloj.
- **Listeners en los IT.** `RecipientConfirmationListenerIT` llama al listener sin su proxy (`AopTestUtils.getUltimateTargetObject`): con el proxy, `@ApplicationModuleListener` lo hace asíncrono y los casos de «no envía nada» pasarían vacíos.
- **Pares clave-valor del log** (`addKeyValue`): el patrón de consola no los imprime. Compruébalos sobre el evento con un `ListAppender` de Logback, como hace `AuthRateLimiterTest`, no buscándolos en `CapturedOutput`.
- **Registro de eventos de Modulith** (esquema v2, `completion-mode=archive`). Ya no se reenvía nada al arrancar (OW-048). Una fila pendiente que deja un test solo la toca un `EventPublicationRetryJob` activo, y el perfil `test` lo apaga. `EventPublicationRows` (test, `shared.events`) inserta filas y borra solo las suyas. Nada de producción borra de `event_publication`; la purga solo toca `event_publication_archive`.
- **`@ApplicationModuleTest`** descarta las clases de fuera de los módulos incluidos aunque entren con `@Import`. Para `shared` usa `extraIncludes = "shared"`; las APIs de otros módulos van con `@MockitoBean`. Necesita Docker, así que se llama `*IT`. El de `monitoring` simula `EgressHttpClients` con `@MockitoBean(answers = Answers.RETURNS_MOCKS)`.
- **Conexiones a Postgres en los IT.** Cada contexto de Spring en caché conserva su pool de Hikari (hasta 10 conexiones). Con el límite por defecto de Postgres (100), unos diez contextos distintos bastaban para que el siguiente no arrancara: `FATAL: sorry, too many clients already` en Flyway, en un test que no tiene la culpa. `PostgresTestcontainer` sube `max_connections` a 350. Un `@TestPropertySource` o un `@MockitoBean` nuevos crean otro contexto: reutiliza uno existente si puedes.
- **`@TestConfiguration` anidada** en una clase con `@Nested` se convierte en la configuración por defecto de los tests anidados (aviso de Spring 7.1). Importa la clase del bean directamente, como `TestListener` en `EventPublicationRegistryIT`.
- **Contraseñas de tests.** Ninguna puede estar en `src/main/resources/identity/common-passwords.txt` (OW-039): el registro y el cambio de contraseña la rechazan con `common-password`. `"a".repeat(12)` y parecidas están en la lista.
- **Secretos de prueba de baja entropía** (`"whsec_" + "0".repeat(43)`). Uno con aspecto real dispara gitleaks en `secrets-scan`.
- **`@Timeout` sobre una lectura de socket** necesita `threadMode = SEPARATE_THREAD`; si no, el test se cuelga (ejemplo: `WebhookSenderTest`).
- **Fechas de los checks.** Un check anterior al último cambio de estado del monitor (`statusChangedAt`) no mueve nada. En los tests, fecha los checks después de crear el monitor y en orden.
- **Playwright y la CSP de la interfaz.** En WebKit, `page.screenshot()` inyecta un estilo que la CSP bloquea («Refused to apply a stylesheet»), también con `caret: 'initial'`. No es de la aplicación: cuenta las violaciones y los errores de consola antes de capturar.
- **Capturas en oscuro con WebKit.** Cambiar `colorScheme` con `emulateMedia` sobre una página ya pintada y capturar enseguida deja el repintado a medias: el texto que hereda el color sale con la tinta del tema claro. La aplicación está bien. Espera al color calculado y fuerza un repintado antes de capturar (`switchTheme()` en `e2e/capture/incidents-channels.spec.ts`).
- **`<input type="date">` en WebKit** dispara `change` solo al perder el foco (Chromium, mientras se escribe). Los filtros de fecha del audit log se aplican en `change`: en los E2E, `fillDay` (`e2e/tests/audit-log.spec.ts`) rellena y hace `blur`.
- **Webhooks en los E2E.** Un webhook solo admite `https` (`TargetKind.WEBHOOK`), y el destino de prueba no tiene un certificado en el que confíe la JVM: la entrega no llega y queda en reintento, con `lastError` `TLS handshake failed`. Las pruebas comprueban que aparece, no que llega. El `422 target-not-allowed` se prueba con `https://localhost:…`, que la política siempre rechaza.
- **El interruptor del registro es global.** Un test que cierre el registro (`UPDATE registration_settings SET registration_open = false`) lo reabre en `@AfterEach`: la base es compartida y, cerrado, fallaría el registro de todos los demás tests (`RegistrationClosedApiIT`).
- Esperas con Awaitility o latches, nunca con `Thread.sleep`. La base de los tests es compartida: cada test crea sus datos (emails únicos, ids nuevos) en vez de limpiar.

## Trampas del código

- **Orden de bloqueos.** La fila de `monitor_state` (`FOR UPDATE`) antes de escribir la de `monitors`. En los canales de email, `CHANNELS_OF_ORGANIZATION`, después las filas de `recipient_confirmations` y la del canal al final, en el `flush` del `update` (`@Version`, sin `FOR UPDATE`). Borrar un canal no toma el advisory lock. Detalle: [database-design](docs/database/database-design.md).
- **Tokens de cuenta.** `AccountTokens` bloquea la fila de `users` antes que las de `account_tokens`, tanto en `issue` como en `consume`. Un método nuevo que gaste o invalide tokens dentro de una transacción que escribe la cuenta debe respetarlo, o se cruza con un `issue` y da deadlock.
- **`@Scheduled(fixedDelay…)` con hilos virtuales.** Spring corre todos los `fixedDelay` en un solo hilo, el del dispatcher del motor (cada segundo): un job que pueda tardar los frena a todos y retrasa los checks. Un job así va con `fixedRate`, que tiene hilo propio, y una guarda contra solapes (`AtomicBoolean` en `SuspendedMonitorsJob`), o con `cron`.
- **Todo `UPDATE` a mano sobre `users` sube `version`** (`version = version + 1`). Sin eso, un guardado simultáneo de la cuenta, que cargó la fila antes, la devuelve a `ACTIVE` sin fallar (`AccountDisablingIT`). Vale para el runbook ([7.8](docs/devops/runbook.md#78-queja-por-abuso)) y para cualquier script.
- **`shared.lock.LockSpace`.** Los números nunca se reutilizan ni se cambian: dos versiones de la aplicación conviven durante un despliegue.
- **Reloj de `RecipientConfirmations`.** Trunca `Clock.instant()` a microsegundos: el listener busca la confirmación por `requested_at` con igualdad, y PostgreSQL guarda microsegundos. Una petición nueva que lo escriba con el reloj sin truncar nunca coincide, y el email no sale.
- **Purga de confirmaciones huérfanas.** Son dos sentencias (`SELECT … FOR UPDATE SKIP LOCKED` y un `DELETE` que repite las condiciones), no una: en `READ COMMITTED`, el `NOT EXISTS` de una sola sentencia no ve una referencia que otra transacción confirmó después de su snapshot, y el cascade la borraría.
- **`PATCH` y records.** `@JsonSetter(nulls = Nulls.FAIL)` también rechaza el campo ausente, y un `PATCH` vacío falla. Para un campo que no admite nulo, `@JsonDeserialize(using = NotNullIfPresent.class)` (`shared.web`).
- **Proxy y Tomcat 11.** `server.tomcat.remoteip.internal-proxies` con `/` se lee como lista CIDR y sin `/` como regex. `DeploymentGuardrails` exige proxies en CIDR y `server.forward-headers-strategy=native` en `staging` y `production`; sin ellos la aplicación no arranca.
- **Contraseñas.** `CommonPasswords.rejectIfCommon(field, password)` lo llaman los servicios que fijan una contraseña (`RegistrationService`, `ProfileService`), no Bean Validation. Un servicio nuevo que fije contraseñas debe llamarlo.
- **Email de las invitaciones.** La validación del email (ASCII imprimible, 254 caracteres, minúsculas y sin espacios) está copiada en `CreateInvitationRequest` e `Invitation.normalizeEmail`, porque `identity.domain` es interno y `organization` no lo ve. Si cambia la de `identity` (`User`), cambia la copia, o una invitación guardará un email que ninguna cuenta puede tener.
- **Token en el fragmento y `router.url`.** `takeFragmentToken` limpia la barra con `history.replaceState`, pero el `Router` conserva el fragmento de la navegación inicial: `router.url` sigue llevando `#token=…`. Nada debe copiar `router.url` a otra URL sin recortar el `#` (`SessionService.expire()` y `authGuard` lo recortan para el `returnUrl`; OW-055).
- **`ngCspNonce` en `index.html`.** El builder de Angular copia el nonce de `<app-root ngCspNonce="__CSP_NONCE__">` a otros tres sitios del documento (cuatro en total). `SpaFilter` sustituye **todas** las apariciones del marcador, no la primera: `UiSecurityIT` cuenta cuatro y que ninguna sobra.
- **CSP de la interfaz.** Sin `unsafe-inline`: un atributo `style="…"` estático en una plantilla, un `<style>` en línea o un script en línea sin nonce lo bloquea el navegador. Para estilos, clases o `[style.x]`/`[ngStyle]`, que Angular aplica por el CSSOM. `innerHTML` y `bypassSecurityTrust*` rompen la regla de XSS ([seguridad](docs/security/security-architecture.md#interfaz-web-csp-con-nonce-caché-y-cadenas-de-seguridad)): se interpola.
- **`frontend/src/app/api/schema.d.ts`.** Nunca se edita a mano: sale de `docs/api/openapi.json` con `npm run api:generate`, y `api:check` (dentro del build) falla si no coincide. Si cambias la API, regenera `openapi.json` y después los tipos, en el mismo PR.
- **Tráfico saliente.** Solo el módulo `egress` construye clientes HTTP ([SSRF](docs/security/ssrf-protection.md)); `ArchitectureRulesTests` lo comprueba (regla ArchUnit `ONLY_EGRESS_BUILDS_HTTP_CLIENTS`).
- **`docs/api/openapi.json`.** Es la especificación que sirve la aplicación, normalizada, y nunca se edita a mano. Un cambio de endpoint, de DTO o de anotaciones que la cambie rompe `OpenApiSpecIT` hasta que la regeneres, en el mismo PR: `./mvnw -B test-compile failsafe:integration-test failsafe:verify -Dit.test=OpenApiSpecIT -Dopenapi.write=true`. Un cambio incompatible a propósito (quitar un campo, un endpoint o un valor de un enum) hace fallar `openapi-diff`, que compara con la rama base del PR: se pasa con la etiqueta `breaking-change` y su nota en la release ([guía de API](docs/api/api-guidelines.md#12-openapi)).
- **`@Parameter` de cabecera o de cookie.** Necesita `schema`. Sin él la especificación no es válida y ZAP no la importa entera (importaba 3 URLs de 42 rutas); el job de ZAP falla si importa menos URLs que rutas.
- **CodeQL no modela `JdbcClient`** (Spring 6.1 en adelante). El modelo propio de `.github/codeql/extensions/opswatch-java-models/` hace que `JdbcClient.sql(String)` cuente como destino de una inyección SQL: no lo borres ni lo muevas, o `java/sql-injection` dejará de ver el SQL del repositorio sin avisar. Detalle: [CI/CD](docs/devops/ci-cd.md#otros-workflows).

- **`deploy/` no se prueba en Docker Desktop.** Los secretos son `0400` del UID 10001, y en un montaje de Windows no hay dueños ni modos. `deploy/test/run.sh` corre en el runner (`deploy-check`, en amd64 y en arm64) o, en local, dentro de un contenedor Linux privilegiado con systemd y su propio Docker y el repo **copiado**, no montado. Instala un Caddy en el sistema (`deploy/test/install-caddy.sh`, con un usuario `caddy`), así que se niega a empezar si ya hay uno: no es para un servidor de verdad. Un check nuevo es un fichero en `deploy/test/checks/`; `run.sh checks <nombre>` corre solo ese.
- **Un cambio en `deploy/` hay que instalarlo antes de desplegar.** `deploy.sh` compara el hash de `deploy/` del commit con `/opt/opswatch/deploy.sha256` y sale con 11 si difieren: cualquier cambio en `deploy/` (también `ssh/` o un comentario) pide `install.sh` en el servidor antes del tag. `install.sh` borra de `/opt/opswatch/<entorno>/` lo que no está en su lista: un fichero de estado nuevo de `deploy.sh` entra también en esa lista (hoy `image.env`, `previous.env` y `deploying.env`). `/opt/opswatch/tools` (`age` y `rclone`) no se poda nunca. `install.sh` se niega si faltan `jq`, `curl`, `unzip`, `iptables`, Caddy 2.8 o el grupo `caddy`.
- **El servidor es compartido: OpsWatch no puede tumbar a los demás servicios.** Es la regla que manda sobre las demás de `deploy/`. Ningún script reinicia ni para Docker o Caddy, escribe en `/usr/local/bin`, cambia la configuración global de `sshd`, ni borra imágenes, volúmenes o redes que no sean de OpsWatch (ni `docker system prune`). `checks/neighbour.sh` lo vigila con un escáner estático y un vecino real: un script nuevo que haga una de esas cosas lo rompe. `age` y `rclone` van en `/opt/opswatch/tools` (`install-tools.sh` se niega a `/usr/local/bin`; `backup-lib.sh` y `gate.sh` lo ponen primero en el `PATH`). Y el repositorio es público: la documentación no nombra los demás servicios del servidor, su IP ni sus puertos.
- **`restart: "no"` y el vigilante.** Docker levanta al arrancar lo que tenga `always`, `unless-stopped` o `on-failure` (la aplicación termina con 143), y OpsWatch saldría antes de que estén las reglas del firewall. Los contenedores los levanta `supervise.sh` (un timer por entorno, cada minuto) o `deploy.sh`, después de comprobar el firewall: una caída tarda hasta un minuto en recuperarse. `supervise.sh stop <entorno>` deja `/etc/opswatch/<entorno>/stopped`, y con ella `deploy.sh` sale con 13. Si `docker.service` no está activo, el vigilante lo dice y termina: no arranca Docker.
- **Las unidades del vigilante son plantillas.** Se activan como las de las copias: `systemctl link` del `.service` y del `.timer`, y después `systemctl enable --now opswatch-supervise@<entorno>.timer`. `enable` con la ruta de una instancia no vale.
- **La unidad del firewall es `Wants` de `docker.service`, no su requisito** (sin `Requires`, `RequiredBy` ni `PartOf`, y sin `RemainAfterExit`, para que `Wants` la repita cada vez que arranca Docker). Un fallo del firewall deja parado a OpsWatch, no a los demás.
- **`caddy-site.sh` valida la configuración entera en una copia, como el usuario de Caddy y no como root** (root podría crear ficheros de registro de otros sitios que Caddy después no podría escribir). Recarga con `systemctl reload`, nunca reinicia, y si falla deja todo como estaba. El `Caddyfile` del servidor solo gana la línea `import opswatch.caddy`.
- **La clave de staging vacía no abre staging.** `{file.…}` vacío casaría con una clave, cabecera o cookie vacías: `opswatch.caddy` exige que la clave no venga vacía en las tres entradas (`vars_regexp`), y `caddy-site.sh` no instala sin una clave válida que el usuario de Caddy pueda leer (`/etc/opswatch/caddy/staging-key`, `0440` de root y del grupo `caddy`; `/etc/opswatch` es `0711`).
- **El proxy de confianza es el gateway de cada red `edge`** (`.1`), no el Caddy. Un proceso del propio servidor llega con esa IP y puede falsear el `X-Forwarded-For` o entrar a staging sin su clave (T-58): aceptado. La aplicación es la `.2`, y el sitio de Caddy tiene las dos IP escritas (`DEPLOY_APP_IP` de `deploy/env/<entorno>.env`): si las cambias, cámbialas en los dos sitios (`checks/proxy.sh` lo comprueba).
- **La salida de `deploy.sh` por SSH es pública** (los registros de Actions de un repo público). Solo mensajes propios: ni salida de Docker, de Compose o de `backup.sh`, ni líneas de la aplicación, ni IP. Lo demás va al fichero de `/var/log/opswatch/` (`run` en `deploy.sh`).
- **`docker buildx imagetools create` cambia el digest** al convertir un manifiesto suelto en un índice, salvo con `--prefer-index=false`. `promote.sh` lo lleva y comprueba el digest del registro después de cada tag; un `X.Y.Z` que ya existe con otro digest no se mueve.
- **La petición del despliegue se valida en dos sitios** (`gate.sh` y `deploy.sh`, cada uno con sus expresiones regulares, porque `deploy.sh` no se fía de la puerta). Cambiar el formato de la versión, del digest o del hash es cambiar los dos y `checks/gate.sh`.
- **Un environment de GitHub que no existe lo crea el propio job, sin protección.** Un tag empujado antes de crear `staging` y `production` los crea sin aprobación ni restricción de ramas y sin sus secretos.
- **`checks/gate.sh` crea un usuario, un `sudoers` y un `sshd`.** Solo para el runner o un laboratorio; se niega a empezar si `opswatch-deploy` ya existe. En Ubuntu 26.04 el `sudo` es `sudo-rs`: el `sudoers` de `deploy/ssh/` tiene que valer con los dos.
- **Token en la URL y registro de Caddy.** La baja de un clic lleva `?token=` (RFC 8058). El `log` de `deploy/caddy/opswatch.caddy` borra ese parámetro: uno nuevo que sirva para actuar tiene que añadirse ahí. Con la aplicación caída, Caddy apunta la petición entera en su registro general y ese filtro no llega: aceptado. No pongas `handle_errors` para taparlo: calla también los errores de los demás sitios del servidor.
- **Emails.** `spring.mail.host` y `opswatch.mail.from` son obligatorias en todo perfil (`shared.mail`).
  - `staging` y `production` exigen STARTTLS y autenticación (`application-deployed.yml`). `Environment.getProperty` no encuentra las claves escritas con corchetes en el YAML (`"[mail.smtp.starttls.required]"`): se leen con `Binder`.
  - JavaMail pone el nombre de la máquina en el `EHLO` y en el `Message-ID`, y en Windows resolverlo tarda segundos por email. Los perfiles `local` y `test` lo evitan con `mail.smtp.localhost` y `mail.from` en `spring.mail.properties`.
  - Un `JavaMailSender` montado a mano en un test necesita lo mismo.
- **Listeners que envían emails** (`@ApplicationModuleListener`) llevan `@Transactional(propagation = NOT_SUPPORTED)`: el SMTP no debe retener una conexión de la base. Si el envío falla, relanzan la excepción y el reintento de publicaciones se encarga.

## Decisiones que no se reabren

- **Contraseña mínima de 12 caracteres.** No se propone bajarla: NIST SP 800-63B rev. 4 pide 15 con un solo factor, y 12 ya queda por debajo.
- **Sin comprobación de huellas de claves de desarrollo.** Las claves son aleatorias por máquina, `secrets/` está en `.gitignore` y gitleaks es obligatorio: [environments](docs/devops/environments.md#por-qué-no-se-comprueba-la-huella-de-una-clave-de-desarrollo).
- **Nada con secretos en Git**, ni siquiera de desarrollo: se generan con `scripts/dev-keys.sh`.
- **Una cuenta sin verificar que se vuelve a registrar no recibe otra verificación**, solo el aviso de cuenta existente. Mandársela abriría *pre-hijacking*: alguien crea la cuenta con un email ajeno y su contraseña, y la dueña la verifica. La salida es el reset de contraseña (OW-047). Ver las decisiones de OW-037 en el [backlog](docs/roadmap/backlog.md).

## Herramientas en esta máquina (Windows, Git Bash, PowerShell 5.1)

- `perl -i` sobre texto con acentos necesita `perl -CSD -Mutf8`. Sin `-Mutf8` los patrones con tildes no casan y no avisa.
- `awk -v f="C:\Users\..."` destroza la ruta (toma `\U` como escape). Pásala por `ENVIRON`.
- Un escape como `\u202E` en los parámetros de una herramienta de edición se decodifica y deja el carácter invisible en el fichero. Escribe `\\u202E` y comprueba después con `perl -CSD -ne` que no queda ningún carácter invisible.
- Un heredoc largo (`cat > f <<'EOF'`) puede fallar con «unexpected EOF». Escribe el fichero con la herramienta de escritura.
- En PowerShell 5.1, un `Remove-Item` en el mismo comando que un texto con `/**` o con `"C:\Program Files\..."` lo bloquea un chequeo de seguridad. Separa los comandos.
- La carpeta del repo es `SaaS springboot`, con un espacio: entrecomilla siempre la ruta.
