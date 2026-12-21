# Plan del frontend web de la v1.0.0 (FE)

**Fecha:** 2026-12-18
**Decisión de negocio (Ricardo):** la v1.0.0 sale con interfaz web. El frontend es el primer cliente real de la API y la pone a prueba antes de que la 1.0.0 la congele. El despliegue (Fase 6) se diseña una sola vez, con la interfaz incluida. El portafolio necesita una demo visual en la URL pública.
**Estado:** aprobado el 2026-12-18

Decisiones tomadas (todas de Ricardo, 2026-12-18):

- **Orden:** el frontend va antes del despliegue y dentro del milestone v1.0.0 (#162).
- **Stack y despliegue:** Angular 22 en `frontend/`, construido por Maven y servido por la aplicación desde el jar. Detalle en [ADR-014](docs/adr/ADR-014-frontend-angular.md) (#163).
- **Alcance:** primera entrega, el recorrido de la demo: cuenta, organizaciones y proyectos, monitores, incidentes y canales de notificación. Segunda entrega, también antes de la 1.0.0: miembros e invitaciones, audit log y perfil.
- **Idioma:** inglés, como los emails y los errores de la API. Sin i18n.
- **Diseño:** dirección A «Ledger», con modo oscuro (System · Light · Dark).
  - Schibsted Grotesk e IBM Plex Mono autoalojadas (OFL) e iconos Phosphor (MIT).
  - Papel y tinta. El color solo marca estados, y siempre con forma propia más etiqueta.
  - Las maquetas están en `.maquetas/frontend/a-ledger/`, fuera de git. La F0 las pasa a `docs/design/`.
- **Versiones:** Node 26.15.1 (LTS «Lithium»), Angular 22.3, `frontend-maven-plugin` 2.0.2, Playwright 1.66.1 y `openapi-typescript` 7.13.0.
- **Huecos de la API que encontraron las maquetas:** ninguno entra en la v1.0.0. Son añadidos compatibles (un endpoint o un valor nuevo) y no necesitan llegar antes de que la 1.0.0 congele la API. Quedan anotados en la sección v1.0.0 del backlog como candidatos sin issue, para después de la 1.0.0 (no hay milestone posterior todavía, y el script de issues exige uno):
  - serie de latencia por intervalos;
  - `sort=severity` (hoy `sort=status` es alfabético, `endpoints-v1.md:261`);
  - uptime de cada monitor en la lista;
  - recuento de checks por estado.
  - El nombre del proyecto en un incidente y el incidente activo de un monitor se resuelven en el cliente con lo que ya hay (la lista de proyectos, y el filtro `monitorId` y `status` de incidentes).

Por confirmar (mientras tanto se asume lo indicado):

- El job `e2e` pasa a ser un check obligatorio de `main` desde la F2. Añadirlo a la protección de la rama lo hace Ricardo.
- Las pantallas de la segunda entrega no llevan maquetas propias: se arman con las piezas de A y se enseñan en una galería de capturas antes del merge.

**Alcance:** solo `opswatch`: `frontend/` (nuevo), `pom.xml`, `Dockerfile`, `identity/security`, `application-local.yml`, CI (`.github/`) y documentación. Las referencias `archivo:línea` son de `main` al 2026-12-18 (`3e005e9`). Cada fase es una issue, una rama `feat/ow-NNN-<slug>` y un PR. Los ejecutores en paralelo trabajan en worktrees que salen de esa rama.

## Arquitectura

| | Hoy | Con el cambio |
|---|---|---|
| Rutas que no son de la API | Todo cae en la cadena de la API, que termina en `anyRequest().authenticated()` (`identity/security/SecurityConfiguration.java:94`): un `GET /` da `401` | Una cadena nueva para la interfaz, entre la de la documentación (`@Order(1)`, l. 47) y la de la API (`@Order(2)`, l. 59). Los `GET` que no son de prefijos reservados devuelven `index.html` |
| CSP | `default-src 'none'; frame-ancestors 'none'` para todo (`API_CSP`, l. 39) | La API conserva la suya. La interfaz lleva su CSP con un nonce por petición |
| Build | Maven sin Node | `frontend-maven-plugin` instala Node 26.15.1 y ejecuta `npm ci`, lint, tests, la comprobación de tipos y el build hacia `target/classes/static`. `-Dfrontend.skip` lo salta |
| Imagen | La etapa de build es `eclipse-temurin:25-jdk-alpine` (`Dockerfile:5`) | La etapa de build pasa a `eclipse-temurin:25-jdk` (glibc), por digest: el Node oficial que descarga el plugin no corre en musl. La etapa de ejecución sigue en Alpine |
| Desarrollo local | Sin interfaz. `opswatch.web.base-url` vacía en `local` (los emails van sin enlace) | `ng serve` con proxy de `/api` a `:8080`. `local` añade `http://localhost:4200` a `opswatch.security.cors.allowed-origins` y pone `opswatch.web.base-url: http://localhost:8080` |
| CI | `build` corre `./mvnw -B verify` (`ci.yml:36`). CodeQL solo `java-kotlin` (`codeql.yml:43`). Dependabot sin `npm` | `verify` incluye el frontend; job `e2e` nuevo (F2); CodeQL con `javascript-typescript`; Dependabot `npm` en `frontend/` |

**Prefijos reservados:** `/api/`, `/actuator/`, `/v3/api-docs`, `/swagger-ui`. Una ruta de la API que no existe sigue dando Problem Details en JSON, nunca `index.html`. Así una caché o un cliente no reciben HTML donde esperan JSON.

**Invariantes:**

- La cadena de la API no cambia y sus respuestas conservan `API_CSP`. Lo comprueba un IT.
- `index.html` lleva `Cache-Control: no-store`, porque su nonce cambia en cada petición. Los ficheros con hash llevan un año e `immutable`.
- El access token solo vive en memoria. Lo único que guarda el navegador es el tema (`ow-theme`).
- Ante un `401`, el cliente hace un solo refresh y un solo reintento. Los refresh se serializan entre pestañas con `navigator.locks`, porque dos simultáneos con la misma cookie cierran la sesión (ADR-004).
- Los tipos de la API se generan desde `docs/api/openapi.json` y nunca se editan a mano.

## Contrato

**Servidor → interfaz (F1).**

- `GET` a cualquier ruta que no sea de un prefijo reservado ni un fichero estático: `200`, `text/html`, `index.html`. Lleva estas cabeceras:
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'nonce-<n>'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`;
  - `Cache-Control: no-store`;
  - las mismas cabeceras de seguridad que la API.
  - `<n>`: 16 bytes aleatorios en base64, distintos en cada petición. El servidor sustituye el marcador `__CSP_NONCE__` de `<app-root ngCspNonce="__CSP_NONCE__">` por el nonce.
- Ficheros estáticos (`*.js`, `*.css`, `*.woff2`, `*.svg`, `*.ico`): `200` con `Cache-Control: public, max-age=31536000, immutable` si el nombre lleva hash, o `no-cache` si no.
- La CSP admite el ajuste mínimo que exija el build de Angular, por ejemplo el CSS crítico en línea. El criterio es que ninguna página registre una violación de CSP en la consola (lo comprueban las E2E).

**Rutas de la interfaz que ya fija el backend** (los enlaces de los emails, con el token en el fragmento):

| Ruta | Email | Entrega |
|---|---|---|
| `/verify-email#token=…` | Verificación de cuenta (`AccountEmails.java:33`) | 1.ª |
| `/reset-password#token=…` | Reset de contraseña (`AccountEmails.java:34`) | 1.ª |
| `/notification-recipients/confirm#token=…` | Confirmación de destinatario (`RecipientConfirmationEmails.java:43`) | 1.ª |
| `/notification-recipients/unsubscribe#token=…` | Pie de baja (`UnsubscribeLinks.java:24`) | 1.ª |
| `/invitations/accept#token=…` | Invitación (`InvitationEmails.java:38`) | 2.ª |

Las cinco son públicas (sin sesión), salvo aceptar una invitación, que pide iniciar sesión con la cuenta invitada.

**Interfaz → API.** Los tipos generados con `openapi-typescript` van en `frontend/src/app/api/schema.d.ts`. Las peticiones van al mismo origen. El login devuelve el access token en el cuerpo y la cookie de refresh. `refresh` y `logout` son `POST` con `Content-Type: application/json`. Los errores se muestran por su `code` de Problem Details, con `requestId` a mano para soporte.

## Cambios por capa

### Servidor (F1)

- `identity/security/SecurityConfiguration.java:39-100` → cadena de la interfaz (`@Order` entre 1 y 2), filtro del nonce y cabeceras.
- Nuevo controlador o manejador de la SPA en `identity/web` (o donde encaje con los límites de Modulith): sirve `index.html` con el nonce y respeta los prefijos reservados.
- `src/test/java/.../EndpointAuthorizationMatrixIT.java:54` → filas del endpoint nuevo.
- `src/main/resources/application-local.yml:29-32` → `cors.allowed-origins` con `http://localhost:4200` y `opswatch.web.base-url`.
- `pom.xml:229-310` → `frontend-maven-plugin` 2.0.2 (Node 26.15.1) con las ejecuciones de §Arquitectura y la propiedad `frontend.skip`.
- `Dockerfile:5-15` → etapa de build con glibc, `frontend/` copiado antes del `package` y caché de npm montada.

### Frontend

- F1, `frontend/` nuevo: espacio de trabajo de Angular 22 (componentes standalone, signals, TypeScript estricto, `@angular/build`), salida a `target/classes/static`, `proxy.conf.json`, `theme-init.js` externo, tokens de diseño de A, angular-eslint, Vitest y el script de tipos de la API con su comprobación.
- F2: sesión (interceptor, refresh con `navigator.locks`, recuperar la sesión al cargar), shell (organización, proyecto, navegación, menú de usuario con el tema) y las páginas públicas de cuenta (login, registro, verificación, reset).
- F3: monitores (lista con resumen, detalle con gráfico de los últimos 200 checks y estadísticas, alta y edición con los errores de la API, pausa, reanudación y borrado) y organizaciones y proyectos.
- F4: incidentes (lista, detalle, timeline, acknowledge) y canales de notificación (email con sus destinatarios, webhook, prueba y entregas), más las dos páginas públicas de destinatarios.
- F5: miembros e invitaciones (con `/invitations/accept`), audit log y perfil.

### CI y documentación

- F1:
  - `.github/workflows/codeql.yml:43` → `javascript-typescript`;
  - `.github/dependabot.yml` → `npm` en `/frontend`;
  - `npm audit --audit-level=high` en el build;
  - `docs/design/` (F0);
  - `docs/devops/docker.md` (la etapa de build);
  - `docs/devops/environments.md:14` (CORS de `local`);
  - `docs/security/security-architecture.md` §6 (la CSP de la interfaz).
- F2:
  - job `e2e` en `ci.yml` con PostgreSQL, Mailpit, el jar y Playwright (Chromium y WebKit, este último detrás de un proxy HTTPS de prueba);
  - `docs/testing/testing-strategy.md`;
  - `docs/security/threat-model.md` §1 (el frontend entra en el modelo).
- Cada fase: la entrada del backlog pasa a **Hecha**, y el README mueve a Implemented lo que ya está en `main`.

## Amenaza → control

| Amenaza | Control | Prueba que lo cubre |
|---|---|---|
| XSS por datos de la API (nota de acknowledge, nombres, URL) | Interpolación de Angular, sin `innerHTML`; CSP sin `unsafe-inline` | E2E con una nota `<img src=x onerror=alert(1)>`: se ve literal y no hay violación de CSP |
| Robo del access token | Solo en memoria; nada en `localStorage` ni `sessionStorage` salvo `ow-theme` | Unitaria del servicio de sesión; E2E que lee el almacenamiento tras el login |
| CSRF en `refresh` y `logout` | `SameSite=Strict`, `TrustedOrigins` y JSON obligatorio, sin cambios | ITs existentes; E2E con `ng serve` (origen 4200 en la lista) |
| Dos pestañas refrescan a la vez y cierran la sesión | `navigator.locks` | E2E con dos páginas del mismo contexto |
| Clickjacking | `frame-ancestors 'none'` | IT de cabeceras de `index.html` |
| Nonce reutilizado o `index.html` cacheado | Nonce por petición y `no-store` | IT: dos `GET /` dan nonces distintos y `no-store` |
| HTML servido en una ruta de la API | Prefijos reservados | IT: `GET /api/v1/nope` da Problem Details en JSON |
| Redirección abierta tras el login (`returnUrl`) | Solo rutas internas relativas | Unitaria del guard de login |
| Dependencias npm vulnerables | `npm ci` con lockfile, `npm audit`, Dependabot `npm`, CodeQL JS/TS | CI |
| Token de un enlace de email en los logs o en el `Referer` | El token va en el fragmento, nunca llega al servidor; la página lo lee y limpia la URL | E2E de `/verify-email`: tras verificar, la URL ya no tiene fragmento |

## Pruebas

- **IT del servidor (F1)**, `UiSecurityIT`:
  - `GET /` y un enlace profundo (`/monitors/x`) dan `index.html` con CSP, nonce y `no-store`;
  - dos peticiones dan nonces distintos;
  - un fichero con hash lleva `immutable`;
  - `/api/v1/**` conserva `API_CSP`;
  - `GET /api/v1/nope` da JSON;
  - `/actuator/health` no cambia.
  - Más las filas de la matriz de autorización.
- **Unitarias (Vitest):**
  - el interceptor: un refresh, un reintento, el lock y que no haya bucle si el refresh da `401`;
  - el servicio de tema;
  - el mapeo de Problem Details;
  - el guard de `returnUrl`;
  - las páginas con token en el fragmento.
- **E2E (Playwright, F2 en adelante):**
  - el recorrido de la demo: registro, email en Mailpit, verificación, login, organización, proyecto, monitor contra un destino de prueba local (con `opswatch.egress.allowed-private-cidrs=127.0.0.0/8`, como en la verificación de la v0.5.0), incidente y acknowledge;
  - recargar conserva la sesión;
  - dos pestañas;
  - XSS de la nota;
  - cero violaciones de CSP;
  - axe sin violaciones graves;
  - en Chromium y en WebKit con el viewport del iPhone 15, y los dos temas en las pantallas clave.
- **Revisión visual:** en cada fase, una galería de capturas (claro y oscuro, escritorio e iPhone) comparada con las maquetas de A, que Ricardo ve antes del merge.

## Fases

| Fase | Encargo (agente → rutas) | Criterio de aceptación | Despliegue |
|---|---|---|---|
| F0 · Diseño en el repo (PR de docs) | `ejecutor` → `docs/design/`: tokens de A (paleta clara y oscura con contrastes, tipografía, espacios, movimiento, glifos de estado) y las capturas de referencia | Enlaces y capturas presentes; sin caracteres invisibles | Merge |
| F1 · Base: Angular en el jar (OW-051) | `backend` → `identity/security`, controlador de la SPA, `application-local.yml`, ITs, `pom.xml`, `Dockerfile`. `frontend` → `frontend/` (base, build, tema, tipos, lint, Vitest). `ejecutor` → CI y docs | `./mvnw -B verify` en verde con el frontend; `java -jar` sirve la interfaz en `:8080`; `docker build` en verde; `UiSecurityIT` en verde | Merge; nada que desplegar |
| F2 · Sesión, shell y cuenta (OW-052) | `frontend` → sesión, shell, tema y páginas de cuenta. `tester` → job `e2e` e infraestructura (Mailpit, proxy HTTPS para WebKit) | `verify` y `e2e` en verde en Chromium y WebKit; galería revisada | Merge |
| F3 · Monitores, organizaciones y proyectos (OW-053) | `frontend` → páginas. `tester` → E2E de monitores | Ídem | Merge |
| F4 · Incidentes y canales (OW-054) | `frontend` → páginas. `tester` → E2E del recorrido completo | Ídem; recorrido de la demo de punta a punta | Merge |
| F5 · Segunda entrega (OW-055) | `frontend` → miembros e invitaciones, audit log y perfil. `tester` → E2E | Ídem | Merge. Después sigue la Fase 6 (despliegue) |

Las issues OW-051 a OW-055 se añaden al backlog (milestone v1.0.0) al aprobar este plan; los cuatro huecos de la API, como candidatos sin issue. Se sincronizan con `node scripts/sync-issues.mjs --run`.

## Registro

<Al cerrar cada fase: PRs y commits, desvíos y decisiones nuevas. La fase siguiente arranca en sesión nueva leyendo esta sección.>

### F0 · Diseño en el repo (2026-12-18)

- **PR #170** (rama `docs/design-frontend`, sin issue): `docs/design/README.md` (sistema de diseño de A «Ledger»), 16 capturas en `docs/design/references/` (8 pantallas en claro y oscuro) y la fila de `design/` en `docs/README.md`.
- **Correcciones respecto a las maquetas**, ya aplicadas en el documento:
  - borde de controles en claro `#837d6b`, no el `#8A8472` de la primera tabla de `NOTAS.md`;
  - `--shimmer` en claro era circular y no se pintaba: queda `rgb(251 249 244 / 0.6)`. Se comprueba en la galería de la fase que haga los esqueletos de carga.
- **Decisiones:**
  - el documento incluye `theme-init.js` completo y el CSS de la transición de tema, porque las fases siguientes no tienen las maquetas en git;
  - la hoja de componentes (`parts`, 13 110 px) se enlaza, no se incrusta;
  - los PNG ya salían optimizados de Playwright: suman 8,3 MB.
- **Para la F1:**
  - los tokens salen del bloque `:root` de `docs/design/README.md` §CSS de referencia;
  - las fuentes (los `woff2` estáticos, no la variable) y los iconos Phosphor salen de sus paquetes npm, con sus licencias;
  - la CSP de la interfaz bloquea los atributos `style="..."` estáticos que usan las maquetas.

### F1 · Base: Angular en el jar (OW-051, 2026-12-18)

- **Rama `feat/ow-051-frontend-base`.** El trabajo se repartió entre tres ejecutores: `backend` y `frontend` en paralelo, en worktrees separados, con el contrato entre los dos fijado de antemano; después, `ejecutor` para CI y documentación sobre la rama ya integrada.
- **Servidor:**
  - `uiSecurityFilterChain` en `@Order(2)`; la cadena de la API pasa a `@Order(3)` sin cambiar su contenido.
  - `SpaFilter` y `SpaRoutes`, en `identity.security`.
- **Desvíos del plan:**
  - **La SPA la sirve un filtro de la cadena, no un controlador.** Al no haber mapping de MVC, `openapi.json` y la matriz de autorización no cambian.
  - **El marcador del nonce sale 4 veces en `index.html`, no 1.** El builder de Angular copia `ngCspNonce` al `<script>` de `theme-init.js`, al `<link>` de estilos y al `<script>` principal, y no se puede apagar. El servidor sustituye todas las apariciones.
  - **La salida trae además `licenses/*.txt`** con las licencias OFL y MIT. Angular no las mete en `3rdpartylicenses.txt` porque no son JavaScript.
- **Decisiones:**
  - Node se instala en `frontend/node`.
  - Fases del plugin:
    - `generate-resources`: Node, `npm ci`, `api:check` y `lint`;
    - `process-resources`: el build;
    - `test`: Vitest.
  - `-DskipTests` y `-Dmaven.test.skip=true` saltan las comprobaciones, no el build.
  - CodeQL pasa a una matriz por lenguaje; la entrada de Java compila con `-Dfrontend.skip`.
  - Dependabot `npm` agrupa Angular con TypeScript e ignora sus minors (`@angular/build` pide `<6.1`).
  - Iconos: `npm run icons:generate` escribe `icon-paths.ts` desde `@phosphor-icons/core`, sin `innerHTML`.
- **Versiones resueltas:** Angular 22.3.4 (CLI 22.3.2), TypeScript 6.0.3, Vitest 5.1.2, angular-eslint 22.8.0, ESLint 10.17.0 y `actions/setup-node` v7.2.0. `openapi-typescript` 7.13.0 pide TypeScript 5, así que lleva un `overrides`.
- **Verificación:**
  - `./mvnw -B verify` con el frontend: 1134 unitarias, 975 de integración y 3 suites de Vitest, en verde.
  - `java -jar` en `:8080`, en `/` y en `/monitors/x`:
    - CSP con nonce distinto en cada petición y `no-store`;
    - `immutable` en los ficheros con hash;
    - la API conserva `API_CSP`;
    - `/nope.js` da `404` en JSON.
  - Chromium y WebKit (iPhone 15): cero violaciones de CSP, fuentes cargadas, tema guardado tras recargar y sin scroll horizontal.
  - `docker build` en verde, y el jar de la imagen lleva `static/`. Primero falló: el Node 26 del plugin enlaza `libatomic.so.1`, que `eclipse-temurin:25-jdk` no trae, y `npm ci` salía con 127. La etapa de build instala ahora `libatomic1`.
- **Revisión (`revisor`) y CI del PR #171:**
  - **Caché de los ficheros sin hash.** El jar reproducible fecha todas sus entradas en 1980, así que con `no-cache` y `Last-Modified` un `theme-init.js` viejo recibía `304` para siempre. Ahora el validador es un `ETag` por contenido (`ShallowEtagHeaderFilter` en la cadena de la interfaz) y `spring.web.resources.cache.use-last-modified: false`.
  - **Mayúsculas.** Los prefijos reservados se comparan sin distinguirlas: `/API/v1/me` da `401` en JSON, no `index.html`.
  - **CSRF.** CodeQL marcó `java/spring-disabled-csrf-protection` en la cadena de la interfaz. Ya no se desactiva: solo ve `GET` y `HEAD`, y no crea sesión ni cookie (lo comprueba `UiSecurityIT`).
  - **Limitación anotada:** una ruta de la interfaz con punto en su último segmento da `404`.
- **Trampa para la F2:** en WebKit, `page.screenshot()` de Playwright inyecta un estilo que la CSP bloquea. Las violaciones se cuentan antes de capturar (anotado en `CLAUDE.md`).
- **Para la F2:** la página provisional (`pages/placeholder-page`) se sustituye por el shell.

### F2 · Sesión, shell y cuenta (OW-052, 2026-12-18 y 2026-12-19)

- **Rama `feat/ow-052-session-shell`**, PR #175. Dos ejecutores en paralelo, en worktrees separados: `frontend` en `frontend/` y `tester` en `e2e/`, con un contrato de nombres accesibles fijado de antemano.
- **Decisiones (orquestador):**
  - **Rutas con el alcance en la URL**, porque el navegador solo guarda `ow-theme`:
    - públicas: `/login`, `/register`, `/forgot-password`, `/reset-password` y `/verify-email`;
    - con sesión: `/orgs/:orgId/projects/:projectId/monitors` (F3), `/orgs/:orgId/incidents` y `/orgs/:orgId/channels` (F4), `/orgs/:orgId/members`, `/orgs/:orgId/audit-log` y `/account` (F5);
    - `/` lleva a la primera organización y su primer proyecto, en el orden de la API.
  - **Sesión:** el token solo en un signal; refresh al arrancar y ante un `401`, con una promesa compartida por pestaña y `navigator.locks` (`ow-refresh`) entre pestañas. Sin `Authorization` en `/api/v1/auth/**`.
  - **E2E en `e2e/`** (raíz, `package.json` propio) con Playwright 1.66.1 y `@axe-core/playwright` 4.14.1, versión aprobada por Ricardo el 2026-12-18. Tres proyectos:
    - `chromium`, por `http`;
    - `webkit-iphone`, detrás de un proxy HTTPS de prueba con certificado generado por `openssl` al arrancar;
    - `chromium-ng-serve`, para el CSRF desde el origen 4200.
  - **Crear organizaciones y proyectos es de la F3.** Aquí solo están los estados vacíos.
- **Hecho:**
  - `verify` completo en verde: 1140 unitarias, 980 de integración y 11 suites de Vitest.
  - `npm run test:all`: 85 de 89 E2E en verde. Los 4 rojos eran un defecto real de axe (`label-content-name-mismatch` en el menú de usuario), ya corregido: el nombre accesible es «<nombre>, account menu» y las iniciales salen por CSS. Tras el arreglo, `pages` y `shell` pasan 34 de 34 en los dos navegadores.
  - El caso de dos pestañas pasa 8 de 8 en cada navegador.
  - **Galería (48 capturas) revisada y aprobada por Ricardo el 2026-12-18**, en el artifact «Galería de la F2 de OpsWatch».
- **Cierre (2026-12-19, sesión nueva tras apagarse la PC):**
  - El primer run del job `e2e` en CI corrió `npm run test:all` completo sobre `214fd84` (incluye el arreglo de los menús, `0d80d5d`) y pasó en 3 min 36 s. Sustituye a la repetición local que quedó pendiente.
  - **CodeQL** marcó una alerta alta (`js/incomplete-sanitization`) en `safe-return-url.spec.ts`: el caso del salto de línea se construía con `'/%0d%0a'.replace(…)`. No es un defecto de la aplicación, pero el check bloquea: el caso pasa a ser el literal `'/\r\n'`.
  - `threat-model.md` §1 ya decía que la interfaz entra en el modelo (llegó con el commit de los E2E, `e6133cf`); la nota «sigue diciendo que el frontend no existe» del registro anterior era vieja.
  - OW-052 a **Hecha**; README, roadmap, `ci-cd.md` (job `e2e` en la tabla y en los checks obligatorios), `testing-strategy.md` y `CLAUDE.md` al día.
  - **`e2e` como check obligatorio de `main`:** decidido (ya no está pendiente). Como con `CodeQL` y `openapi-diff` en OW-042, es un ajuste del repositorio y no un fichero: lo añade Ricardo en la protección de la rama, ligado a GitHub Actions (`app_id` 15368).

### F3 · Monitores, organizaciones y proyectos (OW-053, 2026-12-19 y 2026-12-21)

- **Rama `feat/ow-053-monitor-pages`**, desde `bee67b8`. Dos ejecutores en paralelo, en worktrees separados:
  - `frontend` en `.claude/worktrees/f3-frontend` (rama `ow-053-frontend-tmp`);
  - `tester` en `.claude/worktrees/f3-e2e` (rama `ow-053-e2e-tmp`).
- **Contrato** de rutas, permisos por rol, textos y nombres accesibles: `.claude/f3-contrato.md`, fuera de git. Los E2E se escriben contra él sin ver las páginas.
- **Decisiones (orquestador):**
  - Rutas nuevas: `/orgs`, `/orgs/new`, `/orgs/:orgId/settings`, `/orgs/:orgId/projects`, `…/projects/new` y `…/projects/:projectId/settings`. Los monitores cuelgan de `…/monitors`: `new`, `:monitorId` y `:monitorId/edit`.
  - Sin dependencias npm nuevas: el gráfico es un SVG propio, con los cálculos en funciones puras.
  - El aviso del incidente activo de las maquetas pasa a la F4: OW-054 ya resuelve en el cliente el incidente activo de un monitor.
  - Un `PATCH` lleva solo los campos que cambiaron, con `If-Match`. Un `412` o un `409` ofrecen recargar.
  - La lista y el detalle se recargan cada 30 s con la pestaña visible.
  - Los filtros de la lista van en la query (`status` y `q`, a la API).
  - El diálogo de confirmación es el `<dialog>` nativo, con un toast en el shell.
  - El rol sale de `myRole`, con una copia de la matriz de `Role.java` en el cliente.
  - Los E2E abren `127.0.0.0/8` en `start-app.sh` y vigilan un destino de prueba propio en `127.0.0.1`. El nombre `localhost` lo rechaza siempre la política SSRF.
- **Interrumpida el 2026-12-19 porque Ricardo apagó la PC.** Los dos ejecutores se detuvieron a medias, y su avance quedó en un commit en cada rama temporal:
  - `0ad7ad2`, frontend: `problem.ts`, `core/chart`, `core/format` y `core/permissions`;
  - `f77f0b8`, E2E: `start-app.sh`, `target-server.mjs`, los helpers, las specs nuevas y la galería.
- **Retomada el 2026-12-21** en sesión nueva. Los dos encargos se relanzaron desde el transcript, sobre esos commits. El último fichero del `tester` (la galería de la F3) no había llegado a guardarse y se escribió de nuevo. Las ramas temporales se unieron en `feat/ow-053-monitor-pages` sin conflictos.
- **Revisión (`revisor`) del frontend**, una pasada. Tres defectos confirmados, corregidos con su prueba:
  - tras «Replace headers», una fila heredada con el valor vacío se guardaba como `value: ''` y borraba el secreto (un `Authorization`, por ejemplo). Ahora cada cabecera exige valor, en el alta y en la edición;
  - el buscador ignoraba el mismo texto tras «Clear filters» (`distinctUntilChanged` no veía los `setValue` sin evento);
  - «No checks yet.» salía dos veces, en el gráfico y en «Recent checks». El gráfico dice ahora «Not enough checks to chart yet…» con 0 o 1 checks.
- **También de la revisión:**
  - pausar o reanudar suben la generación del monitor, así que la recarga de 30 s ya no pisa el estado nuevo;
  - un `409 conflict` en `pause` o `resume` recarga el monitor;
  - renombrar la organización manda `If-Match` con el `ETag` de `GET /organizations/{orgId}` (el ejecutor creía que no existía ese `GET`);
  - la tabla de monitores lleva roles ARIA explícitos, porque bajo 760 px se apila con `display:grid` y Safari pierde la semántica de tabla.
- **Quedan sin cambiar, a propósito:**
  - el valor de una cabecera se escribe en un campo de texto, no de contraseña;
  - las páginas de detalle, formulario y ajustes leen `snapshot.paramMap` una vez (por la interfaz no se llega a cambiar de parámetro con el mismo componente);
  - `/orgs/B/projects/<proyecto de A>` muestra un instante los monitores de A antes del «Project not found».
- **E2E sobre la rama unida.**
  - Un defecto de la interfaz: axe `label-content-name-mismatch` en las fichas de resumen (`aria-label="1 Down"` con dos `span` sin espacio). Ahora el nombre sale del contenido, con un espacio real.
  - Ajustes de las specs:
    - el radio `HEAD` se elige por su etiqueta;
    - el gráfico se espera con dos checks que respondan;
    - `expectSignedIn` espera `networkidle`, porque sin eso WebKit registraba «Importing a module script failed» con un `page.goto` justo tras el login.
- **Ajustes visuales tras comparar la galería con las maquetas**, todos en el detalle:
  - la etiqueta de la racha de fallos encima de la banda («19 timeouts in a row», que pide la tabla de tipografía de `docs/design/README.md`);
  - el gráfico a la altura de la maqueta, con horas cada 30 min;
  - un halo del color del papel en «Degraded above», que chocaba con las marcas;
  - la tabla de estadísticas más compacta.
- **Añadidos del `frontend` fuera del contrato:**
  - `Keep current headers` junto a `Replace headers`;
  - una sección `Details` en los ajustes de organización y proyecto;
  - un aviso para quien abre por URL un alta o una edición sin permiso.
- **El menú `Projects` del shell solo aparece con un proyecto en la URL** (como en la F2). En `/orgs/:orgId/projects` no está; el contrato no lo fijaba.
- **Verificación final (`0886d9b` y la documentación):**
  - Vitest: 344 pruebas en 26 ficheros; `lint`, `build` y `api:check` en verde; el jar con la interfaz sale con `./mvnw -B -DskipTests package`.
  - E2E (F2 y F3):
    - `chromium`: 72 de 72;
    - `webkit-iphone`: 67, con 5 saltadas, las de `infrastructure.spec.ts`, que solo valen en escritorio;
    - `chromium-ng-serve`: 2 de 2.
  - Galería: 48 de 48.
  - `verify` completo con los IT: lo corre el CI del PR. El código Java no cambia en esta fase.
- **CodeQL en el PR #177** marcó `js/resource-exhaustion` (alta) en `e2e/scripts/target-server.mjs`: `/slow?ms=N` fijaba la duración de un `setTimeout` desde la petición. El tope con `Math.min` no le basta a CodeQL. La ruta tiene ahora un retraso fijo de 1 200 ms, el único valor que usaban las specs.
- **Galería** en el artifact «Galería de la F3 de OpsWatch»: 15 pantallas, en claro y oscuro y en escritorio y iPhone, junto a las maquetas `overview`, `monitor` y `new-monitor`. Aprobada por Ricardo el 2026-12-21.
- **Trampas para las fases siguientes:**
  - Playwright 1.66.1 pide chromium 1260 y webkit 2413. En esta máquina no estaban: `npx playwright install chromium webkit` en `e2e/`.
  - Para correr los E2E en otros puertos, además de `E2E_APP_PORT`, hace falta `E2E_APP_URL`. Sin ella, `globalSetup` busca el 8080.
  - `playwright.gallery.config.ts` pasa `strictDiagnostics` en `use` sin tipo: un `tsc` sobre `e2e/` lo marca (viene de la F2; `e2e/` no tiene script de typecheck).

### F4 · Incidentes y canales (OW-054, 2026-12-21)

- **Rama `feat/ow-054-incident-channel-pages`**, desde `c0af934`. Dos ejecutores en paralelo, en worktrees separados:
  - `frontend` en `.claude/worktrees/f4-frontend` (rama `ow-054-frontend-tmp`);
  - `tester` en `.claude/worktrees/f4-e2e` (rama `ow-054-e2e-tmp`).
- **Contrato** de rutas, permisos, textos y nombres accesibles: `.claude/f4-contrato.md`, fuera de git.
- **Decisiones (orquestador):**
  - Rutas nuevas: `/orgs/:orgId/incidents/:incidentId`, y `channels/new`, `channels/:channelId` y `channels/:channelId/edit`. Las dos páginas públicas de destinatarios usan el marco de las de cuenta.
  - Lista de incidentes con tres filtros de estado (`All`, por defecto; `Active`; `Resolved`), proyecto y monitor, en la query. El monitor solo llega por el enlace `Incident history` del detalle del monitor.
  - El aviso del incidente activo (de la F3) va en la lista de monitores, hasta 3 por proyecto, y en el detalle del monitor. No son regiones vivas: su tiempo avanza cada segundo.
  - El secreto de un webhook se enseña en la misma página del alta o de la rotación, nunca en el estado del router, la URL ni el almacenamiento.
  - Editar destinatarios o la URL exige reescribirlos (`Replace recipients`, `Replace URL`): la API los devuelve enmascarados.
  - `confirm` envía el token al cargar, como `/verify-email`. `unsubscribe` espera el clic: un escáner de enlaces que ejecute JavaScript no debe dar de baja a nadie.
  - Los webhooks solo admiten `https` (`TargetKind.WEBHOOK`): en los E2E, la prueba de un webhook no llega (queda en reintento con `TLS handshake failed`), y lo que se comprueba es que la entrega aparece.
  - La pestaña `Notification channels` no aparece para un `VIEWER`, que no tiene `CHANNEL_READ`.
- **Decisiones del `frontend` fuera del contrato**, aceptadas:
  - el resumen de incidentes no trae `acknowledgedBy`, así que los avisos piden `GET /incidents/{id}` por cada incidente `ACKNOWLEDGED` (de 0 a 3 peticiones más por recarga). Añadirlo a la API es un cambio compatible para después de la 1.0.0, como los otros huecos;
  - un `MEMBER` que abre el alta o la edición de un canal por URL ve `You can't change notification channels.`, sin formulario ni peticiones;
  - el contador de la nota cuenta unidades UTF-16, como `maxlength`;
  - un `http://` en la URL de un webhook se rechaza en el cliente, sin petición.
- **Revisión (`revisor`)**, una pasada. Un defecto confirmado: sin guarda de reentrada, un doble clic repetía el acknowledge (y el segundo daba `409`), el alta de un canal, `Send test` o el `PATCH` de activar (con el `ETag` viejo, `412`). La app es zoneless y `[disabled]` llega en el siguiente render. Corregido con su prueba, junto con cuatro mejoras:
  - el estado vacío al cambiar de filtro;
  - el error de `Show 25 more`, que se tragaba;
  - el contador de la nota;
  - una petición de más para el `MEMBER`.
- **E2E sobre la rama unida.** Un defecto de la interfaz: dos `Clear filters` con filtros y cero resultados (el contrato era ambiguo). Queda uno: el del estado vacío.
- **Ajustes visuales tras comparar la galería con la maqueta:**
  - la insignia de la cabecera del incidente lleva el fondo tonal;
  - Duration es mono siempre;
  - la pista de `Project` depende de la selección;
  - el estado de los destinatarios lleva forma y color;
  - la `dl` de configuración del canal tiene 520 px de ancho;
  - los `select` tienen el aspecto de los campos (en WebKit salían con el gris nativo);
  - un encabezado con `tabindex="-1"` no muestra el anillo de foco;
  - y, de la F3, «last 1 check» en singular.
- **La galería en WebKit** salía con el repintado a medias en oscuro: el `h1`, las etiquetas y los iconos seguían con la tinta del tema claro. No es de la aplicación: una sonda en WebKit dio los colores oscuros correctos, tanto al cambiar el esquema del sistema como `data-theme`. Era la captura, que cambiaba `colorScheme` sobre la misma página y capturaba enseguida. `switchTheme()` espera al color calculado y fuerza un repintado.
- **Verificación final:**
  - Vitest: 493 pruebas en 34 ficheros; `lint`, `build` y `api:check` en verde.
  - E2E locales contra el jar de la rama: `demo-journey`, `incidents` y `channels` en `chromium`, y las mismas en `webkit-iphone` salvo el test de filtros, que se corrigió después y lo corre la CI.
  - CI del PR #178: `build` (con los IT), `e2e` (la suite completa, en 10 min 24 s), `image`, CodeQL y `openapi-diff` en verde. El código Java no cambia.
  - Galería: 21 pantallas, en claro y oscuro y en escritorio y iPhone, en el artifact «Galería de la F4 de OpsWatch».
- **Coste en la CI:** el job `e2e` pasa de unos 9,5 min a unos 10,5; los incidentes se abren en segundos con `failureThreshold: 1`.
- **Tras el merge** (`fd6552c`), el job `e2e` de `main` falló una vez en una prueba de la F3 (`workspace-quality.spec.ts:115`, `webkit-iphone`). axe midió un contraste de 1,06 en un texto a mitad de la animación de entrada de la página: se lanzaba al navegar, sin esperar a las animaciones. Desde el #179, `expectNoSeriousViolations` espera a `networkidle` y a las animaciones finitas antes de analizar, en todas las pruebas de axe.

### F5 · Miembros, invitaciones, audit log y cuenta (OW-055, 2026-12-21)

- **Rama `feat/ow-055-members-audit-account`**, desde `703074e`. Dos ejecutores en paralelo, en worktrees separados con `node_modules` enlazado:
  - `frontend` en `.claude/worktrees/f5-frontend` (rama `ow-055-frontend-tmp`);
  - `tester` en `.claude/worktrees/f5-e2e` (rama `ow-055-e2e-tmp`), con los E2E escritos contra el contrato, sin ver las páginas, y corridos después sobre la rama unida.
- **Contrato** de rutas, permisos, textos y nombres accesibles: `.claude/f5-contrato.md`, fuera de git. Sin maquetas: las pantallas salen de las piezas de la dirección A.
- **Decisiones (orquestador):**
  - Rutas nuevas: `/orgs/:orgId/members`, `members/invite`, `/orgs/:orgId/audit-log` y `/account` (sustituyen a las páginas vacías de la F2), y la pública `/invitations/accept`.
  - Las acciones de cada miembro son botones en la fila (`Change role`, `Remove`, `Leave`), no un menú. Irse de la organización está en la fila propia.
  - Las reglas de rol de la API, como funciones puras: lo privilegiado (`OWNER`, `ADMIN`) solo lo toca un `OWNER`; el propio rol solo se baja; un `ADMIN` invita solo a `Member` y `Viewer`. El `409` del último `OWNER` no se adivina: sale en el diálogo.
  - Al invitar, `Viewer` va marcado por defecto (el menor privilegio).
  - `/invitations/accept` es pública y espera el clic, para que se vea con qué cuenta se acepta. Sin sesión, el token se guarda **solo en memoria** y sobrevive al paso por el login; una recarga lo pierde. Un `400 invalid-token` lo conserva (la API no lo gasta: puede valer para otra cuenta, con `Use another account`).
  - Audit log: una acción por filtro, el actor entre los miembros actuales, `From` y `To` en hora local con el día de `To` incluido, páginas de 50 con cursor y sin recarga periódica. Etiqueta y detalle de cada acción del catálogo, como funciones puras.
  - Cambiar la contraseña olvida la sesión local (el servidor ya las revocó todas) y lleva a `/login?reason=password-changed`, que lo avisa.
- **Decisiones del `frontend` fuera del contrato**, aceptadas:
  - en `Change role` ningún radio viene marcado y el botón se activa al elegir uno;
  - el audit log no pinta la tabla hasta tener los miembros, para no mostrar `A former member` por una carrera; una acción, un actor o un día inválidos en la query se ignoran;
  - textos de apoyo en las denegaciones (`Only an owner or an admin can read it.`);
  - `Account settings` va sin icono en el menú de usuario (no hay uno en `icon-paths.ts`);
  - `SessionService` gana `whenKnown()`, `endLocal()`, `setProfile()` y `logout(to)`, y `ConfirmDialog`, un aviso de Problem Details dentro del diálogo. `shell/section-page.ts` se borró: ya no la usa ninguna ruta.
- **Revisión (`revisor`)**, una pasada. Un defecto confirmado: el `Router` conserva el fragmento de la navegación inicial aunque `takeFragmentToken` limpie la barra, así que un `401` al aceptar (con el refresh también en `401`) llevaba `#token=…` al `returnUrl` del login. Corregido en tres sitios, con su prueba: `expire()` y el guard de sesión recortan el fragmento, y la página de aceptar deja también el estado del router sin él. Las otras cuatro páginas con token tienen el fragmento en `router.url`, pero nada suyo lo copia. Mejoras, también corregidas: `Sign out` y `expire()` olvidan el token de la invitación; el esqueleto del audit log no se queda junto al error de los miembros; un `To` del año 9999 ya no da `400`; el error de `Role` se borra al elegir otro; y los campos de fecha ya no se vacían ni lanzan peticiones a mitad de escribir el año (Chrome dispara `change` con `0002`, `0020`…).
- **E2E sobre la rama unida:** sin defectos de la interfaz. Dos ajustes de las pruebas: un actor sin entradas de verdad (`member.joined` también lo cuenta como actor) y `fillDay`, porque en WebKit un `<input type="date">` solo dispara `change` al perder el foco.
- **La primera CI del PR** cayó en una prueba de Vitest de la F3 que dependía del reloj real (`monitor-detail-page.spec.ts`: esperaba «Checked 21 s ago» y salió «24 s» en un runner lento). `testing/fixtures.ts` fecha todo desde un `NOW` fijado al importar el módulo, y la página lo compara con `Date.now()` al pintar. Las dos pruebas que miran segundos (`monitor-detail-page` y `monitors-page`) congelan ahora solo `Date` en ese `NOW` (`vi.useFakeTimers({ toFake: ['Date'] })`); los temporizadores siguen siendo reales.
- **Fuera de las pruebas y de la galería:** las invitaciones caducadas (habría que mover el reloj del servidor) y `Show 50 more` del audit log, que sí cubre Vitest.
- **Verificación final:**
  - Vitest: 746 pruebas en 40 ficheros; `lint`, `build` y `api:check` en verde.
  - E2E locales contra el jar de la rama: `members`, `audit-log`, `profile` y `members-quality` en `chromium` y `webkit-iphone` (28 de 28, unos 2 min con 2 workers), y `shell`, `account`, `session`, `permissions` y `workspace-quality` en `chromium` (31 de 31).
  - Galería: 23 pantallas, en claro y oscuro y en escritorio y iPhone, en el artifact «Galería de la F5 de OpsWatch» (fuente en `.claude/galeria-f5/`, fuera de git).

## Pendiente de decidir

- Hosting y proveedor de email: antes de la Fase 6, no en este plan.
