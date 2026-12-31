# Plan del despliegue en un servidor compartido y ARM (OW-062, OW-063 y OW-060)

**Fecha:** 2026-12-28
**Decisión de negocio (Ricardo):** OpsWatch se despliega en la VM ARM de Oracle que ya existe, sin dividirla ni contratar otra. Convive con los servicios que ya corren ahí.
**Estado:** aprobado el 2026-12-28 | F1a y F1b hechas; sigue la F2

Decisiones tomadas:

- **OpsWatch no puede tumbar a sus vecinos.** Es la regla que manda sobre las demás. El paquete de `deploy/` se escribió para un servidor propio y la rompe en cuatro sitios (§Arquitectura).
- **Un solo modo de despliegue.** El paquete pasa a suponer siempre un servidor compartido. Vale igual en uno dedicado, y mantener dos modos es probar dos.
- **Imagen para arm64 y amd64.** La segunda se conserva para poder irse a un servidor x86 sin tocar nada.
- **El TLS lo pone el Caddy del servidor.** Ya ocupa los puertos 80 y 443. El contenedor de Caddy de OpsWatch desaparece.

Confirmada por Ricardo al aprobar el plan (2026-12-28):

- **La v1.0.0 sale con el registro cerrado**, y se abre con un `UPDATE` cuando haga falta (OW-061). Cambia la decisión del 2026-12-21, «registro abierto». Motivo: OpsWatch hace peticiones a las URL de cualquier persona registrada, y una queja por abuso llega a la cuenta que aloja también a los demás. Los controles técnicos de este plan no quitan ese riesgo; un registro cerrado lo reduce mucho.

**Alcance:** `deploy/`, `.github/`, la documentación y el servidor. No toca la aplicación Java ni la interfaz. Las referencias son de `main` al 2026-12-28 (`27fea64`). El trabajo va en worktrees nuevos desde `origin/main`.

## Arquitectura

| | Hoy | Con el cambio |
|---|---|---|
| Imagen | Solo amd64 (`ci.yml`, job `image`) | Un índice con amd64 y arm64, cada una construida en su propio runner |
| Entrada | Contenedor de Caddy en 80 y 443 (`deploy/caddy/compose.yml`) | Un sitio en el Caddy del servidor, que llega a cada aplicación por su IP fija. Ningún puerto publicado |
| Proxy de confianza | La IP del contenedor de Caddy (`.2` de cada `edge`) | El gateway de cada `edge` (`.1`), que es como la aplicación ve al servidor. La `.2` pasa a la aplicación |
| Fallo del firewall | `docker.service` requiere la unidad: **no arranca Docker, y caen todos** | Solo OpsWatch se queda parado |
| Quién arranca los contenedores | Docker (`restart: unless-stopped`) | Una unidad de systemd, después de comprobar el firewall (`restart: "no"`) |
| `age` y `rclone` | En `/usr/local/bin`: **pisa las versiones de los demás** | En `/opt/opswatch/tools`, y solo los usan los scripts de OpsWatch |
| Recursos | Pensados para un servidor propio de 4 GB, 2 CPU por aplicación | Topes de CPU por contenedor, y el primero que mata el kernel si falta memoria es OpsWatch |
| Imágenes viejas | No se borran | Tras un despliegue bueno se quedan la actual y la anterior de cada entorno |

**Por qué systemd y no la política de reinicio de Docker.** Al arrancar, Docker levanta por su cuenta lo que tenga `always` o `unless-stopped`, y también lo que tenga `on-failure` si terminó con error (`daemon.restore` llama a `ShouldRestart`, comprobado en el código de la 29.8.2; la aplicación termina con 143). Con cualquiera de las tres, OpsWatch podría salir a internet antes de que estén las reglas. Con `restart: "no"` solo lo arranca quien antes comprobó el firewall.

**El vigilante.** Un timer de systemd ejecuta cada minuto `supervise.sh ensure <entorno>`, que también cubre el arranque del servidor y un reinicio de Docker:

1. si el entorno está parado a propósito, o hay un despliegue en curso (el candado de `deploy.sh`), no hace nada;
2. comprueba el firewall y, si falta algo, lo aplica. Si sigue mal, **para los contenedores de ese entorno**, avisa y termina;
3. si falta algún contenedor, `docker compose up -d` con la versión de `image.env`.

El coste es que una caída de la aplicación tarda hasta un minuto en recuperarse, en vez de segundos.

**Parar OpsWatch sin tocar lo demás.** `supervise.sh stop <entorno>` deja una marca y para los contenedores; `start` la quita. Con la marca puesta, ni el vigilante ni un despliegue lo levantan. Es también la respuesta rápida a una queja por abuso.

**El sitio de Caddy se valida antes de instalarlo.** Un fichero no válido en `/etc/caddy` no tumba nada en el momento, pero dejaría a todos los sitios sin volver tras el siguiente reinicio. `caddy-site.sh` prueba la configuración entera en una copia, guarda la anterior, recarga (nunca reinicia) y, si algo falla, deja todo como estaba.

**Queda fuera, a propósito:** separar la IP de salida de OpsWatch de la de los demás. Protegería la reputación de la IP, no la cuenta, y obliga a cambiar la red del servidor.

## Contrato

**Imagen.** `sha-<7>`, `main`, `X.Y.Z` y `X.Y` apuntan a un índice; el digest que se despliega es el del índice. El check obligatorio se sigue llamando `image`. Un despliegue anterior a este cambio no arranca en ARM: no se puede volver a la v0.5.0 en este servidor.

**Redes**

| Entorno | `edge` | Gateway (proxy de confianza) | Aplicación |
|---|---|---|---|
| Producción | `172.30.61.0/24` | `172.30.61.1` | `172.30.61.2` |
| Staging | `172.30.62.0/24` | `172.30.62.1` | `172.30.62.2` |

**Ficheros del servidor que cambian**

| Ruta | Contenido | Permisos |
|---|---|---|
| `/etc/caddy/opswatch.caddy` | Los dos sitios. El `Caddyfile` del servidor solo gana una línea `import` | `0644`, root |
| `/etc/opswatch/caddy/staging-key` | La clave de staging | `0440`, root y grupo `caddy` |
| `/etc/opswatch/<entorno>/stopped` | La marca de «parado a propósito» | root |
| `/opt/opswatch/tools/` | `age`, `age-keygen` y `rclone` | root |

**`supervise.sh <ensure|start|stop> <entorno>`** y **`caddy-site.sh <install|remove|check>`**, los dos como root. `deploy.sh` sale con 13 si el entorno está parado a propósito.

**Lo que ningún script de OpsWatch hace nunca:** reiniciar o parar Docker o Caddy, escribir en `/usr/local/bin`, cambiar la configuración global de `sshd`, y borrar imágenes, volúmenes o redes que no sean suyos (`docker system prune` incluido).

## Cambios por capa

### Imagen (OW-062)

- `ci.yml` → el job de la imagen se divide: uno por arquitectura (`ubuntu-latest` y `ubuntu-24.04-arm`) con Trivy, UID y tamaño, y `image`, que los reúne. En `main` publica el índice.
- `promote.sh` y `release.yml` → la copia del índice conserva su digest; un SBOM por arquitectura.
- `checks/promote.sh` → el caso con un índice de dos arquitecturas.

### Despliegue (OW-063)

- `deploy/compose.yml` → `restart: "no"`, IP fija de la aplicación, proxy de confianza, `cpus` en los dos servicios, `oom_score_adj` y `pids_limit`.
- `deploy/caddy/` → fuera `compose.yml`; `Caddyfile` pasa a `opswatch.caddy`, sin opciones globales. Conserva el filtro del registro, la clave de staging, HSTS y el cierre de `/actuator`.
- `deploy/bin/` → nuevos `supervise.sh` y `caddy-site.sh`. `install.sh` comprueba también `jq`, `curl`, `unzip`, `iptables` y Caddy (hueco anotado en la F4). `install-tools.sh` cambia de destino. `gen-secrets.sh` cambia los permisos de la clave. `deploy.sh` respeta la marca y limpia imágenes propias.
- `deploy/systemd/` → el firewall deja de ser requisito de Docker; nuevos `opswatch-supervise@.service` y `.timer`.
- `deploy/env/` → producción con 1 CPU y staging con 0,5.
- `deploy/test/` → la pila corre detrás de un Caddy instalado en el sistema, con un servicio vecino.
- `deploy-check.yml` → `stack` corre en los dos: `ubuntu-22.04-arm`, la arquitectura y el sistema del servidor, y `ubuntu-latest`. Si el runner ARM no trae Google Chrome, ahí el smoke usa el Chromium de Playwright.

De paso se arregla otro hueco de la F4: sin el contenedor de Caddy, staging ya no necesita la red de producción para arrancar, y el pipeline puede hacer el primer despliegue.

### Documentación

- ADR-016 (hosting: opciones, riesgo de compartir la cuenta y cuándo se reabre) y ADR-015 al día.
- `docker.md`, `ci-cd.md`, `runbook.md` (§2 entera, §7.2, §7.8 y §8), `ssrf-protection.md`, `threat-model.md`, `risk-register.md` y las trampas de `CLAUDE.md`.

## Amenaza → control

| Amenaza | Control | Prueba que lo cubre |
|---|---|---|
| Un fallo del firewall deja a los vecinos sin Docker | La unidad ya no es requisito de `docker.service` | `checks/neighbour.sh`: con las reglas rotas y Docker reiniciado, el vecino responde y OpsWatch no corre |
| OpsWatch sale a internet sin firewall | `restart: "no"` y el vigilante | El mismo check: ningún contenedor de OpsWatch arranca sin reglas; si se quitan en marcha, vuelven o se para |
| Un sitio de Caddy no válido tumba a los demás | Validar en una copia, guardar la anterior y recargar | `checks/neighbour.sh`: con un fichero roto, no cambia nada en `/etc/caddy` y el vecino responde |
| Staging abierto porque falta la clave: `{file.…}` vacío casaría con una clave vacía | `caddy-site.sh` no instala sin una clave válida, y el sitio exige que la clave no venga vacía | `checks/proxy.sh`: sin fichero o con él vacío, `403` en las tres entradas |
| Un cliente falsea su IP | Solo se confía en el gateway de cada red, y Caddy pone su propio `X-Forwarded-For` | `checks/proxy.sh`, el que ya existe |
| OpsWatch agota CPU, memoria o disco | Topes por contenedor, `oom_score_adj`, limpieza de imágenes propias y aviso de disco | `checks/limits.sh`: los topes están puestos, y tras tres despliegues quedan dos imágenes |
| Una versión distinta de `age` o `rclone` rompe las copias de otro | Directorio propio | `checks/neighbour.sh`: lo que hay en `/usr/local/bin` no cambia |
| Una queja por abuso llega a la cuenta compartida | Registro cerrado por defecto, cuentas suspendibles (OW-061) y `supervise.sh stop` | `RegistrationClosedApiIT`, `SuspendedMonitorsJobIT` y `checks/supervise.sh`. **Riesgo residual aceptado:** la cuenta sigue siendo una |

## Pruebas

- **`checks/neighbour.sh`** (nuevo, solo al final): un contenedor vecino con `unless-stopped`, un sitio suyo en el mismo Caddy y otras versiones de `age` y `rclone`. Tiene que seguir igual durante la instalación, un firewall roto, un reinicio de Docker, un sitio no válido, un `stop` y la retirada completa de OpsWatch.
- **`checks/supervise.sh`** (nuevo): caída de la aplicación, reinicio de Docker, marca de parado, despliegue en curso y firewall que no se puede aplicar.
- **Cada control, también en rojo:** se quita y su prueba tiene que fallar.
- **Los checks que ya existen** pasan en las dos arquitecturas. El rollback a la v0.5.0 solo existe para amd64: se prueba en `ubuntu-latest`, y en ARM se vuelve a una versión falsa.

## Fases

| Fase | Encargo (agente → rutas) | Criterio de aceptación | Despliegue |
|---|---|---|---|
| F1a · Imagen (OW-062) | `ejecutor` → `ci.yml`, `release.yml`, `.github/scripts/`, `checks/promote.sh` y `ci-cd.md` | Los checks del PR en verde y, tras el merge, `main` publica un índice que arranca en un runner ARM | Merge |
| F1b · Servidor compartido (OW-063) | `ejecutor` → `deploy/`, `deploy-check.yml` y el resto de la documentación. `revisor` sobre el firewall, el vigilante y Caddy | `deploy-check` en verde en ARM, con `neighbour.sh` y `supervise.sh` | Merge |
| F2 · Servidor (OW-060) | Orquestador con Ricardo | Los criterios de OW-060, y los vecinos responden igual antes y después de cada paso | Staging y después producción |

F1a y F1b van en paralelo, un worktree y un PR cada una: no comparten ficheros. La F2 va en una sesión nueva.

**Cómo se hace la F2 sin arriesgar lo que ya corre:**

1. **Antes de tocar nada:** copia del disco de arranque, copia de `/etc/caddy` y del firewall, y una foto de los vecinos (contenedores y respuesta de cada sitio). La foto no va al repositorio.
2. Cada paso se comprueba contra esa foto. Si un vecino deja de responder, se deshace ese paso antes de seguir.
3. **No se reinicia Docker, Caddy ni el servidor.** Lo que pasa en un reinicio queda probado en el runner, y se mira en el servidor cuando toque uno por otro motivo.
4. El paso que recarga Caddy y el que aplica el firewall se hacen con el visto bueno de Ricardo en el momento, fuera del horario de uso de los demás servicios.

**Lo que tendrá que hacer Ricardo en la F2:** las cuentas de Resend, UptimeRobot y Healthchecks.io, el token de R2, guardar la clave de age y el paquete de secretos en su gestor, y aprobar el paso a producción.

## Registro

### F1a · Imagen (OW-062, #200; 2026-12-28)

- **Rama** `feat/ow-062-imagen-arm64`.
- **Desvío:** la publicación va en un job aparte, `publish`, y no dentro de `image`. Así el job que corre el código de un PR no tiene permiso de escritura en el registro. `image` sigue siendo el check obligatorio y corre siempre: GitHub da por bueno un check obligatorio que se salta.
- **Decisiones:** se publican los mismos bytes que escaneó Trivy (`publish-image.sh` los sube tal cual), y `resolve.sh` rechaza una imagen que no tenga las dos arquitecturas.
- **Para la F1b:** la caché de la imagen se lee con `scope=image-amd64` e `image-arm64`, y `publish-image.sh` toma la imagen del registro de `deploy/test/registry/compose.yml`: no moverlo.
- **Mergeada** en el PR #202 (`b087280`). `main` publicó el índice con `linux/amd64` y `linux/arm64`, comprobado en el registro.
- **Sin probar:** los SBOM de `release.yml`, hasta el primer tag.

### F1b · Servidor compartido (OW-063, #201; 2026-12-28)

- **Mergeada** en el PR #203 (`c17c792`, 2026-12-29).
- **Desvíos:**
  - El sitio de Caddy pone el `X-Forwarded-For` con una sola IP, la del cliente según el servidor. El plan decía que Caddy ponía el suyo, pero con un `trusted_proxies` global de otro servicio habría conservado la cadena del cliente.
  - La unidad del firewall no lleva `RemainAfterExit` ni `PartOf`: es el `Wants` de Docker el que la repite en cada arranque.
  - `caddy-site.sh` comprueba también el choque de dominios. Caddy da por válidos `https://dominio` y `dominio` a la vez, y uno taparía al otro.
  - `deploy-check` va en dos partes por arquitectura, para no acercarse al límite de tiempo.
- **Decisiones:**
  - Docker parado a propósito se queda parado: ni las copias, ni la restauración, ni el despliegue lo arrancan.
  - Una lectura de iptables que falla no es una regla que falta: se repite, y si sigue sin poder leerse, el firewall no se da por bueno. Que una cadena no existe lo decide la lista entera y no el texto del error, que cambia con la versión (el iptables 1.8.7 de Ubuntu 22.04 dice «is incompatible»).
  - Con la aplicación caída, la clave de staging y el token de la baja quedan en el registro general de Caddy. Se acepta: taparlo callaría los errores de los demás sitios (threat model, §7).
- **Revisión independiente:** una pasada, sin bloqueantes. Los tres hallazgos importantes (un Caddyfile a medias con el disco lleno, un firewall colgado que retiene a Docker y una copia diaria que arranca Docker) están corregidos y tienen su prueba en rojo.
- **Puerto 443 en los runners:** en algunos, un proceso del propio runner (`outbound-proxy`) escucha en `127.0.0.2:443` y no se va, así que reintentar no servía. El Caddy de las pruebas escucha solo en `127.0.0.1`, que es donde lo buscan todas. En el servidor no cambia nada.
- **Para la F2:** todo lo del servidor real está sin probar: el Caddy y el firewall con los demás servicios, un reinicio del servidor, Let's Encrypt y R2. Recargar Caddy y aplicar el firewall piden el visto bueno de Ricardo en el momento.

### F2 · Servidor (OW-060, #185; en curso desde el 2026-12-29)

- **Hecho:** copia del disco de arranque y foto de los demás servicios; `deploy/` de `0499e44` instalado; firewall de salida aplicado; secretos de los dos entornos, menos la clave del SMTP; usuario de CI con sus dos claves; secretos y variables de los environments, menos la cuenta de smoke; DNS de los dos nombres; bucket de R2; los dos entornos en marcha con el vigilante activo.
- **Medido:** staging arranca en 64 a 71 s y producción en 33 a 36 s. Los 16 controles del firewall pasan en cada entorno. Los demás servicios, iguales tras cada paso.
- **Desvío:** los dos entornos arrancaron con una clave de SMTP provisional, para probar lo que no es correo antes de tener la cuenta. Los emails fallan hasta poner la de verdad.
- **Registro de producción:** cerrado, sin ninguna cuenta.
- **Falta:** los sitios en Caddy; Resend; el token de R2 y la clave personal de age, y con ellos las copias y su restauración en otra máquina; Healthchecks y UptimeRobot; las cuentas de smoke; `release.yml` a staging, el rollback, la calificación TLS, el email a Gmail y la demo desde el iPhone.

## Pendiente de decidir

Nada. El registro se publica cerrado (aprobado el 2026-12-28).
