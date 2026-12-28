# Docker

Estado: implementado (OW-004, OW-009, OW-051, OW-056 a OW-059 y OW-063) · Última revisión: 2026-12-28

Ficheros: [`Dockerfile`](../../Dockerfile), [`.dockerignore`](../../.dockerignore), [`docker-compose.yml`](../../docker-compose.yml) y, para los servidores, [`deploy/`](../../deploy) ([Producción](#producción)). Este documento explica sus decisiones. Si difieren, manda el código.

## Objetivos

- Imagen pequeña, reproducible y sin herramientas de compilación.
- Ejecución como usuario no root, con el código de la aplicación de solo lectura.
- Ningún secreto dentro de la imagen.
- Healthchecks que reflejen el estado real de la aplicación.
- Un solo `docker compose up` para tener el entorno local.

## Dockerfile multi-stage

1. **build** (`eclipse-temurin:25-jdk`, sobre glibc): descarga las dependencias de Maven en una capa propia, que se cachea mientras no cambie el `pom.xml`. Después copia `frontend/` y `src/main`, construye la interfaz y compila la aplicación sin tests, y extrae las capas de Spring Boot. La interfaz acaba dentro del jar ([Frontend en la imagen](#frontend-en-la-imagen)).
2. **runtime** (`eclipse-temurin:25-jre-alpine`): crea el usuario 10001 y copia las cuatro capas en `/app` (`opswatch.jar` más `lib/`). Declara el healthcheck y arranca con `java -jar opswatch.jar`.

| Decisión | Motivo |
|---|---|
| Etapa de build en `eclipse-temurin:25-jdk` (glibc), no en `-alpine` | El `frontend-maven-plugin` descarga el Node oficial (binarios enlazados contra glibc), y ese Node no corre en musl: en Alpine, `npm` falla antes de empezar. Además enlaza `libatomic`, que la imagen de Temurin no trae: la etapa instala `libatomic1` con `apt-get` (sin ella, `npm ci` sale con 127). Cambia solo la etapa de build: en la de ejecución no hay Node ni frontend, solo el jar con los ficheros ya construidos, así que sigue en Alpine |
| JDK solo en la etapa de build y JRE en la de ejecución | Sin compilador ni Maven en producción: menos superficie y menos tamaño |
| `eclipse-temurin:25-jre-alpine` | Imagen oficial y pequeña. Si Alpine (musl) diera algún problema con una dependencia nativa, se cambia a la variante Ubuntu (`25-jre`) |
| Imágenes base fijadas por digest | El digest es el del índice multiplataforma (amd64 y arm64). Dependabot (ecosistema `docker`) lo actualiza |
| Una imagen por arquitectura, en un índice | `ci` construye linux/amd64 y linux/arm64 cada una en su runner y publica un índice con las dos: el mismo digest arranca en un servidor x86 y en uno ARM ([CI/CD](ci-cd.md#imagen), OW-062) |
| `apk upgrade --no-cache` en la etapa de ejecución | Alpine corrige sus paquetes antes de que Temurin publique una imagen nueva. Sin esto, Trivy falla durante esos días aunque el digest sea el último. El 2026-12-11, el digest más reciente aún traía `busybox` y `openssl` con CVEs altas ya corregidas en Alpine. Contrapartida: el contenido de la imagen depende del día en que se construye, no solo del digest. En la CI, la etapa de ejecución se construye sin cache (`no-cache-filters: runtime`): con la de GitHub Actions, la capa del `apk upgrade` se reutilizaba hasta que cambiara el digest, y el 2026-12-17 la imagen de `main` salió con un `busybox` (CVE-2026-38754) que Alpine había corregido horas antes |
| Capas de Spring Boot | Un cambio de código solo invalida la capa `application` (57 KB), no los 70 MB de dependencias |
| Cache mounts de `~/.m2` y `~/.npm` | Builds repetidos sin volver a descargar dependencias de Maven ni de npm. El Node que instala el plugin va a `frontend/node`, dentro de la capa, y se descarga en cada build que no reutiliza la capa |
| `-Dmaven.test.skip=true` | Los tests corren en el job `build` de CI. Aquí ni se compilan: `src/test` no entra en el contexto. Salta también las **comprobaciones** del frontend (`api:check`, `lint` y los tests de Vitest), pero **no su build**: sin él el jar saldría sin interfaz. `api:check` no podría correr aquí: necesita `docs/api/openapi.json`, que no entra en el contexto |
| Usuario 10001 sin shell ni home | No root. UID alto para no coincidir con usuarios del host |
| Ficheros propiedad de root | Un proceso comprometido no puede modificar el código de la aplicación |
| `MaxRAMPercentage=75` | La JVM respeta el límite de memoria del contenedor y deja margen para el resto (virtual threads, buffers, metaspace) |
| `ExitOnOutOfMemoryError` | Ante un OOM, el contenedor muere y el vigilante ([`supervise.sh`](#el-vigilante)) lo levanta, en lugar de quedar zombi |
| Flags en `JAVA_TOOL_OPTIONS` | Se pueden cambiar sin reconstruir la imagen. La JVM escribe `Picked up JAVA_TOOL_OPTIONS: …` en stderr al arrancar, y es lo esperado |
| Sin flags de DNS | La cache DNS del [motor](../architecture/monitoring-engine.md#dns) (30 s, y 10 s para los fallos) coincide con los valores por defecto del JDK 25. Además, `-Dnetworkaddress.cache.ttl` no tiene efecto: es una *security property*, no una system property (comprobado en OW-009) |
| Healthcheck contra `liveness` en el puerto de management | `wget` viene en Alpine (busybox). No hace falta instalar `curl` |
| Sin `ARG` ni `ENV` con secretos | Quedarían en las capas y en `docker history` |

Comprobaciones de OW-009:

```bash
docker run --rm --entrypoint id opswatch:local   # uid=10001(opswatch) gid=10001(opswatch)
docker history --no-trunc opswatch:local         # sin secretos: solo instrucciones y JAVA_TOOL_OPTIONS
```

`docker run --rm opswatch:local id` **no** sirve para comprobar el usuario: con un `ENTRYPOINT` en forma exec, `id` llega a la aplicación como argumento.

### Tamaño

Medido en OW-009 (2026-09-28):

| Parte | Sin comprimir |
|---|---|
| Alpine y paquetes de la imagen de Temurin | 31 MB |
| JRE Temurin 25 (`/opt/java/openjdk`) | 198 MB |
| Dependencias (`lib/`) | 70 MB |
| Aplicación (`opswatch.jar`) | 57 KB |
| **Total** | **299 MB** (**138 MB comprimida**) |

**Objetivo: menos de 200 MB comprimida.** Es lo que se descarga en cada despliegue y lo que ocupa en GHCR. El objetivo inicial, menos de 250 MB sin comprimir, contaba con un JRE de 100 a 150 MB. El de Temurin 25 ocupa 198 MB, y unos 60 de ellos son cuatro archivos CDS (uno por combinación de *compressed oops* y *compact object headers*) de los que solo se usa uno.

**`jlink`, evaluado de nuevo en OW-009 y aplazado.** El experimento usó un JRE a medida con los módulos de `jdeps` más `jdk.management`, `jdk.crypto.ec`, `jdk.unsupported`, `jdk.zipfs`, `jdk.localedata` y `jdk.charsets`, sobre `alpine:3.24`. Arrancó bien:

| | Sin comprimir | Comprimida |
|---|---|---|
| Temurin 25 | 299 MB | 138 MB |
| `jlink` | 186 MB | 127 MB |

Solo ahorra 11 MB en lo que se transfiere. No compensa mantener la lista de módulos, porque un módulo olvidado solo falla en ejecución, y quizá en un camino poco usado. Se reconsidera si la imagen comprimida se acerca al objetivo.

La cache AOT del JDK (JEP 483 y relacionados) sigue aplazada: la aplicación arranca en unos 4 s.

## `.dockerignore`

Es una **lista de permitidos**: todo queda fuera salvo `.mvn/`, `mvnw`, `pom.xml`, `src/main/` y `frontend/` (sin `frontend/node/`, `frontend/node_modules/` ni `frontend/.angular/`). Una lista de excluidos obliga a acordarse de cada fichero sensible nuevo. Con una de permitidos, ni `.env`, ni `secrets/`, ni una clave suelta, ni el historial de Git pueden llegar al contexto de build, y por tanto tampoco a una capa.

## Frontend en la imagen

La interfaz Angular (`frontend/`, OW-051) se construye dentro de la etapa de build, con el mismo `./mvnw package` que compila Java:

- **Contexto.** `.dockerignore` deja pasar `frontend/` pero no `frontend/node/` (el Node que instala el plugin: en Windows o macOS sería un binario de otro sistema), `frontend/node_modules/` ni `frontend/.angular/` (la caché del builder). Dentro de la imagen se instalan de nuevo, para glibc.
- **Orden de las capas.** `frontend/` se copia después de resolver las dependencias de Maven (esa capa no se invalida por un cambio de la interfaz) y antes del `package`, porque es ahí donde el plugin ejecuta `npm ci` y el build. Un cambio de `frontend/` o de `src/main/` repite el `package` entero.
- **Caché de npm.** `--mount=type=cache,target=/root/.npm` en el `RUN` del `package`, junto a la de `~/.m2`. `npm ci` reutiliza lo ya descargado. La caché de BuildKit vive en el builder, no en la imagen: en CI, `cache-from: type=gha` guarda las capas, no los cache mounts.
- **Red.** El build necesita acceso a `nodejs.org` (el Node de `frontend-maven-plugin`) y al registro de npm. Sin red, la etapa de build falla en `install-node-and-npm` o en `npm ci`.
- **Qué corre y qué no.** Con `-Dmaven.test.skip=true`, el build de Angular (`npm run build`, hacia `target/classes/static`) corre, y las comprobaciones (`api:check`, `lint`, `test`) no. Corren en el job `build` de [CI](ci-cd.md), con `./mvnw -B verify`.
- **Resultado.** La interfaz va dentro de `opswatch.jar` y la capa `application` de Spring Boot. La etapa de ejecución no cambia: sin Node, sin `frontend/`.

## `docker-compose.yml` (entorno local, V1)

| Servicio | Arranque | Qué hace |
|---|---|---|
| `postgres` | Siempre | `postgres:18-alpine` fijado por digest. Puerto 5432 solo en `127.0.0.1` y volumen `postgres-data` en `/var/lib/postgresql` (`PGDATA` es `/var/lib/postgresql/18/docker` desde la imagen 18). Healthcheck por TCP, porque el servidor temporal de la inicialización solo escucha en el socket Unix. `PostgresTestcontainer` lee la imagen de aquí |
| `app` | Solo con `--profile app` | La imagen de este Dockerfile con el perfil `local`. Espera a que `postgres` esté *healthy* |

Endurecimiento del servicio `app`, comprobado en OW-009:

| Opción | Efecto |
|---|---|
| `read_only: true` más `tmpfs: /tmp` | El sistema de ficheros es de solo lectura. Tomcat y la JVM escriben solo en `/tmp` |
| `cap_drop: [ALL]` | Sin capabilities (`CapEff` a 0): escuchar en 8080 no las necesita |
| `no-new-privileges` | Ningún binario puede ganar privilegios (`NoNewPrivs: 1`) |
| `mem_limit: 1g`, `cpus: 2` | Límites de recursos; la JVM calcula el heap sobre el límite de memoria |
| `stop_grace_period: 40s` | El apagado ordenado espera hasta 35 s. Los 10 s por defecto de Docker lo cortarían con un `SIGKILL` |
| Puertos 8080 y 8081 solo en `127.0.0.1` | Management se publica **solo en local**, para comprobar la readiness. En los despliegues no se publica |

Las variables llegan con `env_file: .env`. El perfil `local` las usa igual que cuando lee `.env` desde el IDE, y `SPRING_DATASOURCE_URL` apunta al servicio `postgres`. En local las variables se ven en `docker inspect`: en staging y producción los secretos van como Docker secrets (ver más abajo).

Uso:

```bash
docker compose up -d --wait postgres              # desarrollo diario: la app desde el IDE con el perfil local
docker compose --profile app up -d --build --wait # todo en contenedores
docker compose --profile app down                 # parar (el volumen de datos se conserva)
docker compose --profile app down -v              # parar y BORRAR los datos locales
```

Las credenciales salen de `.env`, que `scripts/dev-keys.sh` crea con una contraseña aleatoria. Compose lo lee solo, y la aplicación con el perfil `local` lo importa como fuente de propiedades ([entornos](environments.md#env-y-perfil-local)). PostgreSQL fija la contraseña al crear el volumen: cambiarla después en `.env` exige `docker compose down -v`.

Alternativa de comodidad evaluada en OW-004 y **no adoptada**: el soporte de Docker Compose de Spring Boot (`spring-boot-docker-compose`) arranca `postgres` al lanzar la aplicación. Ahorra un comando, pero añade una dependencia que arranca contenedores desde la aplicación y esconde de dónde salen las credenciales. `docker compose up` explícito más `.env` es suficiente.

## Servicios que llegan después

Cada uno entra en su fase, con un profile de Compose para que no arranque si no se pide:

| Servicio | Profile | Fase | Para qué |
|---|---|---|---|
| `mailpit` | `mail` | 4 | Servidor SMTP falso con interfaz web para ver los emails en local. **Llegó en OW-036**: `docker compose --profile mail up -d mailpit`, SMTP en `localhost:1025` (el perfil `local` lo usa) y los emails en `http://localhost:8025`. Imagen fijada por digest |
| `prometheus` | `observability` | 7 | Recoger las métricas de `/actuator/prometheus` |
| `grafana` | `observability` | 7 | Dashboards |
| `target-simulator` | `benchmark` | 7 | Destinos simulados con latencia y fallos configurables ([benchmarks](../performance/benchmark-plan.md)) |
| `redis` | `cache` | 9, **si** [ADR-009](../adr/ADR-009-redis.md) se acepta | — |
| Broker | `broker` | 11, **si** [ADR-010](../adr/ADR-010-event-broker.md) se acepta | — |

## Producción

Estado: implementado en OW-056, con el firewall de salida de OW-057, las copias de OW-058, el despliegue por SSH de OW-059 (`gate.sh`, `deploy.sh` y `release.yml`, en [CI/CD](ci-cd.md#pipeline-de-despliegue-fase-6)) y el servidor compartido de OW-063: el TLS lo pone el Caddy del servidor, un vigilante levanta los contenedores y todo lo que toca la máquina tiene tope o se prueba contra un vecino ([ADR-016](../adr/ADR-016-hosting.md)). Falta OW-060, el alta del servidor, con su usuario de CI, su `sudoers` y sus claves; nada de esto ha corrido todavía en el servidor real ([plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md), [plan del servidor compartido](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md), [ADR-015](../adr/ADR-015-deployment.md)).

**El servidor es compartido.** OpsWatch convive con otros servicios que ya corren en la máquina. Es la regla que manda sobre las demás: ningún script de OpsWatch reinicia ni para Docker o Caddy, escribe en `/usr/local/bin`, cambia la configuración global de `sshd`, ni borra imágenes, volúmenes o redes que no sean suyos (`docker system prune` incluido). `checks/neighbour.sh` la prueba ([más abajo](#prueba-en-un-runner)).

Cómo se opera (alta del servidor, despliegue, rollback, restauración, rotación de secretos e incidentes): [runbook](runbook.md).

Ficheros, todos en [`deploy/`](../../deploy):

| Fichero | Qué es |
|---|---|
| `compose.yml` | Un entorno: aplicación y PostgreSQL. El mismo para `staging` y `prod` |
| `env/staging.env`, `env/prod.env` | Lo que cambia entre entornos (dominio, redes, topes), sin secretos |
| `caddy/opswatch.caddy` | Los dos sitios de OpsWatch para el Caddy del servidor: una plantilla con tres marcadores ([más abajo](#caddy-el-del-servidor)) |
| `bin/caddy-site.sh` | Instala, comprueba o quita esos sitios en el Caddy del servidor, sin tumbarlo |
| `bin/supervise.sh`, `systemd/opswatch-supervise@.service` y `.timer` | El vigilante de cada entorno ([más abajo](#el-vigilante)) |
| `bin/install.sh`, `bin/gen-secrets.sh`, `bin/deploy-hash.sh` | Instalar en el servidor, generar secretos y calcular el hash de `deploy/` |
| `bin/gate.sh`, `bin/deploy.sh` | El comando forzado de la clave SSH de CI y lo que ejecuta: desplegar, volver atrás y el estado ([CI/CD](ci-cd.md#por-ssh-con-un-comando-forzado)) |
| `ssh/sudoers`, `ssh/authorized_keys.example` | Lo que el alta del servidor activa para el usuario de CI ([más abajo](#el-usuario-de-ci)) |
| `bin/egress-firewall.sh`, `systemd/opswatch-egress-firewall.service` | El firewall de salida y la unidad que lo aplica ([más abajo](#firewall-de-salida)) |
| `bin/backup.sh`, `bin/restore.sh`, `bin/restore-check.sh`, `bin/disk-check.sh` | Copia cifrada, restauración, prueba de restauración y aviso de disco y de firewall ([copias de seguridad](#copias-de-seguridad)) |
| `bin/install-tools.sh`, `bin/backup-lib.sh` | Instalar age y rclone con la suma fijada en `/opt/opswatch/tools`, y las funciones comunes de los scripts de copia y del vigilante |
| `env/backup.env.example` | La configuración de las copias, sin valores reales. `install.sh` no la instala |
| `systemd/` | Además de la del firewall, las unidades y los timers de las copias, de la prueba de restauración y del disco |
| `test/run.sh`, `test/checks/*.sh`, `test/fake-app/`, `test/registry/` | La prueba en un runner ([más abajo](#prueba-en-un-runner)) |

### El servidor

`install.sh` lo copia a estas rutas. Lo ejecuta una persona, como root. No instala paquetes, no abre puertos, no crea usuarios y no reinicia nada: eso es el alta del servidor (OW-060).

| Ruta | Contenido | Permisos |
|---|---|---|
| `/opt/opswatch/bin/` | Los scripts de `deploy/bin/` | root |
| `/opt/opswatch/caddy/` | `opswatch.caddy`, la plantilla de los dos sitios. La instala `caddy-site.sh` en el Caddy del servidor | root |
| `/opt/opswatch/tools/` | `age`, `age-keygen` y `rclone` (`install-tools.sh`). `install.sh` lo crea y nunca lo poda | root |
| `/etc/caddy/opswatch.caddy` | Los dos sitios, ya con los dominios y la ruta de la clave puestos. El `Caddyfile` del servidor solo gana una línea `import opswatch.caddy` al final. Lo escribe `caddy-site.sh` | `0644`, root |
| `/var/backups/opswatch/caddy/<fecha>/` | La copia de lo anterior de `/etc/caddy` que guarda `caddy-site.sh` antes de cambiar nada (las diez últimas) | `0700`, root |
| `/opt/opswatch/{staging,prod}/` | `compose.yml` y `opswatch.env`. `deploy.sh` escribe `image.env`, `previous.env` y `deploying.env` (el [estado del despliegue](ci-cd.md#deploysh)), y `install.sh` no los toca | root |
| `/opt/opswatch/ssh/` | `sudoers` y `authorized_keys.example`: copias de `deploy/ssh/`, que no se activan solas | root |
| `/var/log/opswatch/` | El detalle de cada despliegue, `deploy-<entorno>-<fecha>.log`; lo crea `deploy.sh` | `0700`, root; cada fichero `0600`, los 20 últimos por entorno |
| `/opt/opswatch/deploy.sha256` | El hash de `deploy/` del que salió todo lo anterior | root |
| `/etc/opswatch/<entorno>/secrets/` | Un fichero por secreto | Directorio `0700` de root |
| `/etc/opswatch/caddy/staging-key` | La clave que abre staging. Caddy la lee con su usuario | `0440`, root y grupo `caddy`; el directorio `0710` y `/etc/opswatch` `0711`, para atravesarlos sin poder listarlos |
| `/etc/opswatch/<entorno>/stopped` | La marca de «parado a propósito» (`supervise.sh stop`) | root |
| `/etc/opswatch/backup.env` | Remoto de las copias, claves públicas de age y avisos (OW-058) | `0400`, root |
| `/etc/opswatch/backup.agekey` | La clave privada de age del servidor (OW-058) | `0400`, root |
| `/opt/opswatch/systemd/` | Las unidades de systemd: el [firewall de salida](#firewall-de-salida), el [vigilante](#el-vigilante) y las [copias](#copias-de-seguridad). Las activa una persona | root |
| `/var/backups/opswatch/<entorno>/` | Copias locales, ya cifradas (OW-058), y el candado del despliegue `.deploy.lock` | `0700`, root |

Es idempotente: con los mismos ficheros no cambia nada, y retira lo que ya no está en `deploy/`. Comprueba antes root, Docker 25, Compose 2.20, `jq`, `curl`, `unzip`, `iptables`, Caddy 2.8 o superior y el grupo `caddy` (lo crea el paquete de Caddy: la clave de staging es suya), y los lista todos si faltan. Si cambió alguna unidad de systemd, recarga systemd (`daemon-reload`), pero no activa ninguna: el [firewall de salida](#firewall-de-salida) y los [vigilantes](#el-vigilante) los activa una persona. Nunca reinicia ni para nada.

**El hash.** `deploy-hash.sh` suma el SHA-256 de cada fichero de `deploy/` (sin `test/`) y de su ruta, en orden de bytes. No cuenta fechas, permisos ni el fin de línea: sale igual desde un checkout de Windows o de Linux. `deploy.sh` lo compara con el hash de `deploy/` del commit que se despliega y se detiene con el código 11, sin cambiar nada, si difieren.

Puesta en marcha de un entorno, con la imagen en `image.env`. Dos pasos tocan lo de todos y van con el visto bueno de Ricardo, fuera del horario de uso de los demás servicios: el firewall de salida y la recarga de Caddy. El procedimiento completo, con lo que se espera de cada paso, está en el [runbook](runbook.md#2-alta-del-servidor):

```bash
sudo bash deploy/bin/install.sh
sudo /opt/opswatch/bin/install-tools.sh                  # age y rclone, en /opt/opswatch/tools
sudo /opt/opswatch/bin/gen-secrets.sh staging            # y prod
# La API key de Resend, a mano: se pega, sin Intro, y se cierra con Ctrl+D. El script le deja el dueño y el modo
sudo sh -c 'umask 077; cat > /etc/opswatch/staging/secrets/spring.mail.password'
sudo /opt/opswatch/bin/gen-secrets.sh staging
# Con el visto bueno de Ricardo: aplica reglas de iptables (solo a los bridges de OpsWatch)
sudo systemctl enable --now /opt/opswatch/systemd/opswatch-egress-firewall.service
sudo /opt/opswatch/bin/egress-firewall.sh check
echo 'OPSWATCH_IMAGE=ghcr.io/ricardoord/opswatch@sha256:<digest>' | sudo tee /opt/opswatch/staging/image.env
cd /opt/opswatch/staging && sudo docker compose --env-file opswatch.env --env-file image.env up -d --wait   # y prod, igual
sudo /opt/opswatch/bin/caddy-site.sh check
# Con el visto bueno de Ricardo: recarga el Caddy del servidor (nunca lo reinicia)
sudo /opt/opswatch/bin/caddy-site.sh install
# Quien levanta los contenedores desde aquí: un vigilante por entorno
sudo systemctl link /opt/opswatch/systemd/opswatch-supervise@.service /opt/opswatch/systemd/opswatch-supervise@.timer
sudo systemctl enable --now opswatch-supervise@staging.timer                   # y prod
```

Esto es para un primer arranque a mano o una recuperación. Con el despliegue en marcha, `image.env` lo escribe `deploy.sh`, que además comprueba el digest y la versión y vuelve atrás si algo falla ([CI/CD](ci-cd.md#deploysh)).

### El usuario de CI

`install.sh` solo deja `ssh/sudoers` y `ssh/authorized_keys.example` en `/opt/opswatch/ssh/`. Activarlos es del alta del servidor (OW-060), una vez, como root. Esta es la forma que prueba [`checks/gate.sh`](../../deploy/test/checks/gate.sh) en un runner con otra ruta; en un servidor de verdad **no se ha ejecutado todavía**:

```bash
# Un usuario sin contraseña (el campo `*`): solo entra con una clave
sudo useradd --create-home --shell /bin/bash --password '*' opswatch-deploy
# Lo único que puede hacer como root: `gate.sh staging` y `gate.sh prod`
# (se comprueba antes de instalarlo: un fichero roto en /etc/sudoers.d deja el servidor sin sudo)
sudo visudo -cf /opt/opswatch/ssh/sudoers && sudo install -m 0440 -o root -g root /opt/opswatch/ssh/sudoers /etc/sudoers.d/opswatch-deploy && sudo visudo -c
# Una clave por entorno (ssh-keygen -t ed25519 -N '' -C opswatch-ci-<entorno>): la pública, en las dos líneas de la plantilla
# (las dos con `restrict`); la privada es el secreto DEPLOY_SSH_KEY de ese environment de GitHub
sudo install -d -m 0700 -o opswatch-deploy -g opswatch-deploy /home/opswatch-deploy/.ssh
sudo install -m 0600 -o opswatch-deploy -g opswatch-deploy <authorized_keys con las dos claves> /home/opswatch-deploy/.ssh/authorized_keys
```

La huella del servidor (`ssh-keyscan` o `/etc/ssh/ssh_host_ed25519_key.pub`, con el formato de `known_hosts`) es la variable `DEPLOY_KNOWN_HOSTS` de los dos environments. Funciona con el `sudo` clásico y con `sudo-rs`, el que trae Ubuntu 26.04.

### Lo que hace `deploy/compose.yml`

- **Imagen por digest, sin `build`.** `OPSWATCH_IMAGE` viene de `image.env`. Sin ella, Compose no arranca.
- **Sin puertos publicados**, ni la aplicación ni PostgreSQL. Quien escucha en el 80 y el 443 es el Caddy del servidor, que llega a la aplicación por su IP fija en `edge`.
- **Endurecida como `app` de `docker-compose.yml`:** `read_only` con `tmpfs: /tmp`, `cap_drop: ALL`, `no-new-privileges` y `stop_grace_period: 40s`. PostgreSQL añade las cinco capacidades que necesita el arranque de su imagen (`CHOWN`, `FOWNER`, `SETUID`, `SETGID` y `DAC_READ_SEARCH`). Esta última es para el `find` del arranque sobre un directorio de datos que ya es de `postgres` y `0700`: sin ella, el primer arranque pasa (el volumen vacío es de root) y cualquier reinicio del contenedor, de Docker o del servidor deja a PostgreSQL en un bucle de `Permission denied`.
- **Dos redes por entorno, sin IPv6.** `edge` (la aplicación, con salida a internet y alcanzable desde el host) y `data` (aplicación y PostgreSQL, `internal: true`). Cada una tiene un **bridge con nombre fijo** (`ow-<entorno>-edge` y `ow-<entorno>-data`, 15 caracteres como máximo: `ow-staging-edge` los usa todos): el firewall de salida casa por interfaz.

  | | `edge` | Gateway (proxy de confianza) | Aplicación | `data` |
  |---|---|---|---|---|
  | Producción | `172.30.61.0/24` | `172.30.61.1` | `172.30.61.2` | `172.30.63.0/24` |
  | Staging | `172.30.62.0/24` | `172.30.62.1` | `172.30.62.2` | `172.30.64.0/24` |

  El gateway (`.1`) es como la aplicación ve al servidor, y la aplicación tiene la `.2` fija (`DEPLOY_APP_IP`): es la IP a la que llega el Caddy del servidor. La mitad alta de cada `edge` (`ip_range`, `DEPLOY_EDGE_DYNAMIC_RANGE`) es para lo que Compose reparte solo, así que la `.2` queda libre aunque otro contenedor arranque antes.
- **`SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES` es el gateway de `edge` con `/32`** (`DEPLOY_EDGE_GATEWAY` en el `.env` del entorno). La aplicación solo se fía del `X-Forwarded-For` que le llega del servidor. Antes, con un Caddy propio, era la IP de ese contenedor. `DeploymentGuardrails` exige la notación CIDR. Cualquier proceso del propio servidor llega con esa misma IP: se acepta ([T-58](../security/threat-model.md#56-configuración-secretos-y-host-tb6)); los contenedores de otras redes de Docker no llegan, porque Docker aísla los bridges.
- **`dns:` a resolvedores públicos** (1.1.1.1 y 9.9.9.9) en la aplicación. Si el DNS del servidor es una dirección de enlace local o privada, la regla de salida que bloquea la metadata ([OW-057](#firewall-de-salida)) la dejaría sin resolver nombres.
- **Secretos como ficheros en `/run/secrets/`**, con el nombre de la propiedad (`configtree`). Nada va en variables de entorno: ni `docker inspect` ni `/proc/<pid>/environ` los muestran.
- **Healthcheck de readiness**, cada 2 s mientras arranca (`start_interval`) y cada 30 s después.
- **`restart: "no"`, y quien levanta los contenedores es el [vigilante](#el-vigilante).** Al arrancar, Docker levanta por su cuenta lo que tenga `always` o `unless-stopped`, y también lo que tenga `on-failure` si terminó con error (la aplicación termina con 143). Con cualquiera de las tres, OpsWatch podría salir a internet antes de que estén las reglas del firewall de salida, que ya no son requisito de Docker. Con `"no"` solo lo arranca quien antes comprobó el firewall: `supervise.sh` o `deploy.sh`.
- **Logs en JSON con rotación** (10 MB y 5 ficheros por contenedor).
- **Topes de un servidor compartido**, para que OpsWatch no agote lo de los demás. El primero que mata el kernel si falta memoria es OpsWatch (`oom_score_adj` positivo, más en la aplicación que en la base):

  | | Memoria | CPU | Procesos | `oom_score_adj` |
  |---|---|---|---|---|
  | Aplicación, producción | 1 GB | 1 | 512 | 700 |
  | PostgreSQL, producción | 512 MB | 0,5 | 128 | 500 |
  | Aplicación, staging | 768 MB | 0,5 | 512 | 700 |
  | PostgreSQL, staging | 256 MB | 0,25 | 128 | 500 |

  Memoria y CPU salen de `deploy/env/<entorno>.env` (`DEPLOY_APP_MEMORY`, `DEPLOY_APP_CPUS`, `DEPLOY_DB_MEMORY` y `DEPLOY_DB_CPUS`; las dos de CPU son obligatorias: sin ellas, Compose no arranca). Los procesos y el `oom_score_adj` están en `compose.yml`. `memswap_limit` es igual que la memoria en los dos servicios: sin él, cada contenedor podría usar otro tanto del swap de todo el servidor. Tras un despliegue bueno, `deploy.sh` borra las imágenes de OpsWatch que no son la actual ni la anterior de ningún entorno, una a una y sin `-f`; nunca un `prune`. **Si el otro entorno está desplegando** (su `.deploy.lock` está cogido), no borra nada y lo anota en el detalle: su imagen nueva puede estar ya en el servidor sin estar todavía en su `image.env`. El candado del otro entorno se toma sin esperar, con un descriptor aparte, y solo se retiene lo que dura la limpieza. `checks/limits.sh` comprueba los topes, la memoria con swap y la limpieza, también con el otro entorno desplegando.
- **Staging y producción comparten los límites de velocidad y las cuotas** de la aplicación: `deploy/env/staging.env` no los toca.
- **SMTP.** `smtp.resend.com`, puerto `2587` (algunos proveedores bloquean la salida por 25, 465 y 587), usuario `resend`. STARTTLS y la autenticación son obligatorios por el perfil `deployed`. La contraseña es el secreto `spring.mail.password`.

### Secretos

`gen-secrets.sh <staging|prod>` los genera en el servidor. **Nunca sobrescribe**: si un fichero existe, lo conserva y solo le corrige el dueño y el modo.

| Fichero | Contenido | Dueño y modo |
|---|---|---|
| `opswatch.security.jwt.private-key` | RSA de 3072 bits, PEM PKCS#8 | UID 10001, `0400` |
| `opswatch.security.encryption.keys.0` | AES-256 en Base64 (32 bytes) | UID 10001, `0400` |
| `opswatch.security.fingerprint.key` | 32 bytes en Base64 | UID 10001, `0400` |
| `spring.datasource.password` | Contraseña de PostgreSQL, en hexadecimal | UID 10001, `0400` |
| `postgres.password` | La misma contraseña, para PostgreSQL | root, `0400` |
| `spring.mail.password` | La API key de Resend. **No se genera**: si falta, el script lo dice con la ruta | UID 10001, `0400` |

**Por qué hay dos ficheros de la contraseña.** La aplicación corre con el UID 10001 y PostgreSQL arranca como root y baja al UID 70. Un solo fichero `0400` no lo leen los dos sin ampliar permisos. Cada servicio monta solo el suyo: PostgreSQL no ve los de la aplicación. Si los dos existen y difieren, el script se detiene.

Las claves de cada entorno se generan en su servidor y no se copian de `secrets/` de desarrollo ([entornos](environments.md#por-qué-no-se-comprueba-la-huella-de-una-clave-de-desarrollo)). Staging genera además `/etc/opswatch/caddy/staging-key`, `0440` de root y del grupo `caddy` (el grupo con el que lee Caddy; el script se niega si no existe).

### Caddy, el del servidor

OpsWatch no trae su Caddy: el servidor ya tiene uno en el 80 y el 443 ([ADR-016](../adr/ADR-016-hosting.md)). `deploy/caddy/opswatch.caddy` es una plantilla con los dos sitios y tres marcadores entre `@@…@@` (los dos dominios, `DEPLOY_DOMAIN` de `opswatch.env`, y la ruta de la clave de staging). `caddy-site.sh` los sustituye, instala el resultado como `/etc/caddy/opswatch.caddy` y añade al `Caddyfile` del servidor una sola línea, `import opswatch.caddy`, al final. Los nombres de sus snippets empiezan por `opswatch_`, para no chocar con los de otros sitios, y no lleva opciones globales: las del servidor (certificados, `trusted_proxies`) son de todos.

| Sitio | Publica | Responde `404` |
|---|---|---|
| Producción | Todo hacia la aplicación (`172.30.61.2:8080`), y `/actuator/health/readiness` desde el 8081 | El resto de `/actuator` (`info`, `prometheus`, `health`…), sin ni preguntar a la aplicación |
| Staging | Lo mismo hacia `172.30.62.2`, tras la clave. La readiness queda abierta, para el despliegue | Igual |

```bash
sudo /opt/opswatch/bin/caddy-site.sh check      # valida, sin escribir nada en /etc/caddy
sudo /opt/opswatch/bin/caddy-site.sh install    # valida, instala y recarga Caddy
sudo /opt/opswatch/bin/caddy-site.sh remove     # quita el fichero y la línea import, y recarga
```

**Cómo no tumba a los demás sitios.** Un fichero no válido en `/etc/caddy` no tumba nada en el momento, pero dejaría a todos sin volver tras el siguiente reinicio. Por eso `install` no escribe nada antes de probar la configuración **entera** (`caddy validate`, con los `import` del `Caddyfile` del servidor) en una copia de `/etc/caddy` con el sitio nuevo:

- **La validación corre como el usuario de Caddy, no como root.** Como root, `caddy validate` podría crear ficheros de registro de otros sitios del servidor que Caddy después no podría escribir. El mismo usuario lee la clave de staging, así que lo que se valida es lo que Caddy va a poder leer.
- **Ningún otro sitio puede usar ya los dominios de OpsWatch.** Caddy compara las claves del `Caddyfile` como texto, así que `https://dominio` y `dominio` validan juntas y se pisan al servir. Por eso `caddy-site.sh` adapta la copia **sin** OpsWatch a JSON (`caddy adapt`, como el usuario de Caddy) y busca con `jq` los `host` de las rutas: si alguno de los dos dominios ya está, sale con 1, no cambia nada y dice cuál. Un comodín (`*.dominio`) o un sitio sin host no es un choque. No imprime la configuración adaptada. `check` también lo hace. `jq` es un requisito del script.
- Si la configuración ya no valida sin OpsWatch, se niega y lo dice: el fallo no es suyo. No lee el entorno de la unidad de Caddy: un `Caddyfile` que dependa de variables que solo existen allí no valida aquí, y el script no toca nada.
- Antes de escribir guarda la copia de lo anterior en `/var/backups/opswatch/caddy/<fecha>/` (las diez últimas), y escribe cada fichero en uno temporal de su directorio, comprueba con `cmp` que es idéntico al origen y solo entonces lo mueve (`mv`): nunca queda uno a medias, y con el disco lleno no se pone un `Caddyfile` truncado. La copia de lo anterior también se comprueba idéntica. Un `Caddyfile` que es un enlace simbólico se rechaza, y la copia de la validación conserva el dueño, el grupo y el modo del original (uno `0640 root:caddy` valida). `OPSWATCH_SYSTEMCTL` (para las pruebas) cambia el `systemctl` que recarga.
- **Recarga con `systemctl reload caddy`; nunca reinicia ni para Caddy.** Si Caddy no está en marcha, deja los ficheros escritos y validados y no lo arranca. Si la recarga falla, deja los ficheros como estaban, recarga otra vez y sale con 2.
- Sale con 0, con 1 si no cambió nada (un requisito, la validación o la escritura fallaron antes de recargar) o con 2 si la recarga falló y se volvió a lo anterior. Es idempotente: sin cambios, lo dice.

Qué hace cada sitio:

- **TLS:** el del servidor, con el certificado automático de Caddy para cada dominio. Los dominios tienen que apuntar al servidor antes de recargar. Las pruebas usan la CA interna (`local_certs` en el `Caddyfile` de prueba).
- **HSTS** `max-age=31536000; includeSubDomains`, una sola vez (lo comprueba `proxy.sh`).
- **El `X-Forwarded-For` lo pone el sitio, con una sola IP** (`header_up X-Forwarded-For {client_ip}`): vale con o sin `trusted_proxies` en las opciones globales del servidor, que conservaría y alargaría el del cliente. El DNS de Cloudflare va **sin proxy**: con él, la aplicación vería la IP de Cloudflare.
- **Staging cerrado.** Sin la clave, `403` y `X-Robots-Tag: noindex`. Se manda de tres formas:
  - la cabecera `X-Staging-Key: <clave>`;
  - la cookie `opswatch_staging=<clave>`;
  - desde el navegador, `https://<dominio de staging>/__access?key=<clave>`: Caddy guarda la cookie (`HttpOnly`, `Secure`, `SameSite=Lax`, 30 días) y redirige a `/`. Con `Strict`, los enlaces de los emails de staging darían `403`.

  La clave sale del fichero `/etc/opswatch/caddy/staging-key`, que Caddy lee en cada petición. **Un fichero que falta o está vacío no abre staging:** el marcador quedaría vacío y casaría con una clave, una cabecera o una cookie vacías, así que las tres entradas exigen además que la clave no venga vacía (`vars_regexp`) y, sin ella, responden `403` (la readiness sigue abierta). Y `caddy-site.sh` no instala sin una clave válida que el usuario de Caddy pueda leer (de 16 a 200 caracteres: letras, números y `. _ ~ -`). Lo prueba `proxy.sh`, también en rojo.
- **Registro de accesos sin credenciales.** Por defecto Caddy oculta `Authorization`, `Cookie` y `Set-Cookie`, pero la opción global `log_credentials` del servidor (que es de todos) los pondría en el registro, con la clave de staging dentro de la cookie. El `log` de `opswatch.caddy` los quita él mismo (`Authorization`, `Cookie`, `X-Staging-Key` y `Set-Cookie`) y también los parámetros `key` (la clave de staging) y `token` (el de la baja de un clic, que viaja en la URL por RFC 8058). `proxy.sh` lo prueba con un Caddy aparte con `log_credentials` y `trusted_proxies` puestos (ni la clave ni el `Authorization` salen en el registro, y un `X-Forwarded-For` falso no llega a la aplicación), y en rojo sin el filtro. **Límite:** con la aplicación caída (`502`), Caddy apunta el error con la petición entera en su registro general, y ahí sí quedan `X-Staging-Key`, `key` y `token`. Un sitio no puede filtrar ese registro, y `handle_errors` callaría también los errores de los demás sitios del servidor: se acepta ([threat model](../security/threat-model.md#7-riesgos-aceptados-de-forma-explícita)).
- **Sin cabecera `Server`.**

### El vigilante

`supervise.sh <ensure|start|stop> <staging|prod>`, como root. Existe porque los contenedores no se reinician solos (`restart: "no"`) y el firewall de salida ya no es requisito de Docker. Un timer de systemd por entorno ejecuta cada minuto `ensure`, que también cubre el arranque del servidor y un reinicio de Docker. El coste es que una caída de la aplicación tarda hasta un minuto en recuperarse, en vez de segundos.

`ensure`, en orden, sin decir nada mientras todo está bien:

1. Si `docker.service` no está activo (alguien lo paró a propósito), lo dice y sale con 1: **no arranca Docker**. Lo pregunta a systemd antes de hablar con Docker, porque `docker.socket` sigue escuchando y cualquier consulta lo arrancaría para todo el servidor. `start` hace lo mismo; `stop` deja la marca y sale con 0, porque no hay nada que parar.
2. Si el entorno está parado a propósito (`/etc/opswatch/<entorno>/stopped`) o todavía no hay un despliegue (sin `image.env`), no hace nada.
3. Toma el candado de `deploy.sh` (`/var/backups/opswatch/<entorno>/.deploy.lock`) **sin esperar**: un despliegue o una restauración en curso se encarga del entorno, y el vigilante lo deja para el siguiente minuto.
4. Comprueba el firewall de salida y, si falta algo, lo aplica. Si sigue mal, **para los contenedores de ese entorno**, lo dice y sale con 1: sin las reglas, OpsWatch no corre. Con todo en marcha, compara una huella (las reglas de `iptables` y las redes de Docker) con la de la última comprobación buena, en `/run`, y solo si cambió pasa por `egress-firewall.sh check` entero: así cada minuto cuesta una consulta a Docker y una a `iptables`. La huella se calcula antes y después del `check` bueno y se guarda solo si coinciden: un cambio de reglas entre medias no se da por comprobado.
5. Si falta algún contenedor, la aplicación o PostgreSQL, `docker compose up -d --wait` con la versión de `image.env`.

`stop` deja la marca y para solo los contenedores de ese entorno; `start` la quita y levanta el entorno. Con la marca puesta, ni el vigilante ni un despliegue lo levantan (`deploy.sh` sale con 13, también `rollback`), y se mantiene tras un reinicio. Es la respuesta rápida a una queja por abuso. `stop` y `start` esperan hasta un minuto al candado de un despliegue en curso; si no llega, `stop` para igualmente.

**Docker parado a propósito tampoco lo arranca ningún otro script.** `deploy.sh` (también `status`), `backup.sh`, `restore.sh` y `restore-check.sh` preguntan a systemd si `docker.service` está activo antes de la primera orden a Docker: `deploy.sh` sale con 13, y las copias fallan y avisan a su URL como en cualquier otro fallo (la copia diaria de las 03:15 no lo arrancaría sola). `disk-check.sh` y `egress-firewall.sh check` también lo dicen sin hablar con Docker. `checks/supervise.sh` lo prueba con Docker parado de verdad y `docker.socket` activo, y en rojo.

Cada consulta a Docker lleva un tope de tiempo: con el demonio colgado, el vigilante no se queda con el candado cogido. **Nunca reinicia ni para Docker**, y nunca toca contenedores, volúmenes ni redes que no sean del proyecto `opswatch-<entorno>`. Escribe en el journal (`journalctl -t opswatch-supervise`) solo cuando hace algo.

Las unidades son plantillas, como las de las copias. Se enlazan una vez y se activa el timer de cada entorno:

```bash
sudo systemctl link /opt/opswatch/systemd/opswatch-supervise@.service /opt/opswatch/systemd/opswatch-supervise@.timer
sudo systemctl enable --now opswatch-supervise@staging.timer opswatch-supervise@prod.timer
```

La unidad va `After=` de `docker.service` y del firewall, y no los requiere ni los arranca. `checks/supervise.sh` prueba la caída de la aplicación, el reinicio de Docker, la marca de parado, un despliegue en curso y un firewall que no se puede aplicar.

### Firewall de salida

Capa 6 de la [protección SSRF](../security/ssrf-protection.md#capa-6-red-infraestructura) (OW-057): aunque un fallo de la aplicación dejara pasar una petición a una dirección no pública, la red la descarta. Aplica a los dos entornos y a las dos redes de cada uno.

| Tráfico | Dónde se controla | Qué se hace |
|---|---|---|
| Reenviado (a internet, a otras máquinas, a otras redes de Docker) | `DOCKER-USER` → `OPSWATCH-FORWARD` | Lo establecido y lo que no sale del bridge pasan; lo que va a un rango no público se descarta |
| Hacia el propio host (SSH, un servicio en `0.0.0.0`; también por el gateway de `data`) | `INPUT` → `OPSWATCH-INPUT` | Solo pasan las respuestas; lo demás se descarta |

Los rangos son los de `IpRangeClassifier` (IPv4): `0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16` (la metadata de la nube), `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4` y `240/4`.

```bash
sudo /opt/opswatch/bin/egress-firewall.sh apply    # pone las reglas (idempotente)
sudo /opt/opswatch/bin/egress-firewall.sh check    # sale con error, y dice qué falta, si no están, no mandan o no cubren una red
sudo /opt/opswatch/bin/egress-firewall.sh remove   # las quita (solo para diagnosticar)
```

- **Cómo se activa.** Una vez, antes de levantar los entornos y con el visto bueno de Ricardo (aplica reglas de `iptables` en un servidor compartido): `systemctl enable --now /opt/opswatch/systemd/opswatch-egress-firewall.service`. `install.sh` no la activa. Solo toca el tráfico de los bridges de OpsWatch (`ow-<entorno>-edge` y `ow-<entorno>-data`).
- **La unidad** es `oneshot`, va `Before=` de `docker.service` y se instala con `WantedBy=docker.service`: Docker la arrastra con un `Wants`, no la requiere. Sin `RemainAfterExit`, se ejecuta otra vez cada vez que Docker arranca, y systemd espera a que termine antes de arrancar `dockerd`. Por eso tiene `TimeoutStartSec=45`: una ejecución colgada (el candado de `xtables`, `iptables` que no responde) no puede retener a Docker, y con él a todos los servicios, más de eso. El script espera 20 s por su `flock` y cada llamada a `iptables` lleva `-w 10` (el `-w` a secas esperaría sin límite). `checks/neighbour.sh` lo prueba con la unidad de verdad (el límite) y con un parche que la cuelga (`sleep infinity`, límite de 5 s): `systemctl restart docker` termina, Docker responde y el vecino vuelve. Así las reglas se aplican antes de que Docker arranque ningún contenedor (también cuando lo despierta `docker.socket`) y otra vez cada vez que se reinicia. Va además `After=` de lo que carga las reglas del servidor en el arranque (`ufw`, `netfilter-persistent`, `nftables` y `firewalld`, los que no estén instalados no estorban), que vaciarían o reemplazarían las suyas. No tiene `ExecStop`: parar Docker o el servidor deja las reglas puestas.
- **Si falla, solo se queda parado OpsWatch.** El firewall ya no es requisito de `docker.service`: con las reglas rotas, Docker arranca igual y los demás servicios del servidor siguen su camino. Los contenedores de OpsWatch no arrancan solos (`restart: "no"`): el [vigilante](#el-vigilante) los levanta solo con el firewall comprobado, y si no puede aplicarlo, los deja parados (o los para) y lo dice. Antes la unidad era requisito de Docker y un fallo del firewall dejaba sin Docker a todos. `checks/neighbour.sh` y `checks/egress.sh` lo prueban con un vecino y las reglas rotas.
- **Si el firewall no se aplica:**
  1. `systemctl status opswatch-egress-firewall` y `journalctl -u opswatch-egress-firewall -b` dicen por qué falló `apply` (falta `iptables`, otra ejecución colgada del `flock`, el módulo `ip_tables`…).
  2. Se arregla la causa y se prueba con `sudo /opt/opswatch/bin/egress-firewall.sh apply` y `check`.
  3. El vigilante levanta OpsWatch en el siguiente minuto. No hay que tocar Docker.
  Para volver a aplicar las reglas a mano, siempre `egress-firewall.sh apply`.
- **Solo toca lo suyo:** las cadenas `OPSWATCH-FORWARD` y `OPSWATCH-INPUT` y un salto a cada una en la primera posición de `DOCKER-USER` y de `INPUT`. Las carga de golpe con `iptables-restore --noflush`, con `iptables -w` y bajo un `flock`. Si `DOCKER-USER` aún no existe (el servidor arranca antes que Docker), la crea.
- **`check`** exige:
  - las cadenas con exactamente sus reglas, y un único salto en la primera posición de `DOCKER-USER` y de `INPUT`;
  - que `FORWARD` pase por `DOCKER-USER` **y que ese salto sea su primera regla**: un `ACCEPT` anterior (ufw, firewalld, un script) deja pasar el tráfico sin llegar a las reglas. Con el backend nftables de Docker no hay salto, y `check` falla. Reiniciar Docker vuelve a poner el salto el primero (comprobado con Docker 29);
  - que cada red `opswatch-<staging|prod>-<edge|data>` que exista use el bridge esperado (`ow-<entorno>-<edge|data>`). Una red creada sin esa opción recibe un bridge automático y queda fuera de las reglas sin que nada lo diga; se arregla recreándola desde `deploy/compose.yml`. Las redes que todavía no existen no son un fallo;
  - que Docker responda: si no, `check` falla y lo dice;
  - una lectura de `iptables` que falla un instante (el candado de `xtables`, Docker cambiando las reglas) **no es «no está»**: se repite hasta tres veces, y si sigue sin leerse, `check` dice «no se pudo leer» y no da el firewall por bueno. Solo «no existe la cadena» o «no existe la regla» (lo que `iptables` contesta con ese texto) cuentan como falta; así un fallo pasajero no hace que el vigilante pare OpsWatch.

  Con `docker.service` parado lo dice y falla, sin hablar con Docker: `docker.socket` lo arrancaría para todo el servidor. Lo ejecuta cada hora `disk-check.sh`, que avisa al vigilante externo si falla ([copias de seguridad](#copias-de-seguridad)); `deploy.sh`, antes de cada despliegue; y el [vigilante](#el-vigilante), cada minuto.
- **IPv6.** El servicio `app` lo apaga del todo (`sysctls: net.ipv6.conf.all.disable_ipv6`): hubo versiones de Docker (CVE-2024-32473, en la 26.0) que dejaban una dirección `fe80::` en redes sin IPv6, y con ella se llega al host sin pasar por ninguna regla.
- **Límites:** solo IPv4 (sin reglas de `ip6tables`); recargar `firewalld` o vaciar `iptables` a mano quita las reglas; y OpsWatch no puede vigilar sitios de su propio servidor. Detalle y razones: [capa 6](../security/ssrf-protection.md#capa-6-red-infraestructura).

### Prueba en un runner

`deploy/test/run.sh` levanta lo anterior en un Linux limpio con Docker y systemd: instala `deploy/` con `install.sh` bajo un directorio de pruebas, genera los secretos con `gen-secrets.sh`, instala un **Caddy en el sistema, como el del servidor** (el binario oficial 2.11.4, con la suma SHA-256 comprobada, un usuario `caddy`, una unidad de systemd y un `Caddyfile` propio con otro sitio, el vecino, y certificado interno), le añade los dos sitios de OpsWatch con `caddy-site.sh` y arranca los dos entornos a la vez, con un Mailpit con STARTTLS y autenticación obligatorios. Después ejecuta `deploy/test/checks/*.sh` a la vez y resume el resultado. Corre en `amd64` y en `arm64` ([CI/CD](ci-cd.md#deploy-check)).

```bash
docker build -t opswatch:deploy-check .
sudo env OPSWATCH_IMAGE=opswatch:deploy-check bash deploy/test/run.sh          # todo, y limpia al terminar
sudo env OPSWATCH_IMAGE=opswatch:deploy-check bash deploy/test/run.sh up       # solo levantar la pila
sudo bash deploy/test/run.sh checks                                        # solo los checks, con la pila en pie
sudo bash deploy/test/run.sh checks supervise neighbour                    # solo esos checks, para depurar
sudo bash deploy/test/run.sh down                                          # quitar todo lo de la prueba
```

- La imagen llega construida: es un paso aparte del workflow, con caché.
- `up` aplica el firewall de salida antes de levantar los entornos y `down` lo quita, así que todos los checks corren con él puesto. Necesita además `iptables`, `python3` e `ip`, y se niega a empezar si ya existen las cadenas `OPSWATCH-*`.
- `up` levanta también un registro local (`registry:3.1.4` por digest, en `127.0.0.1:15000`, proyecto `opswatch-test`) y exporta `TEST_REGISTRY`: ahí las imágenes de prueba tienen digest, que es lo que pide `deploy.sh`. Solo existe para las pruebas.
- Se niega a empezar si ya hay proyectos de Compose con los nombres de los entornos, un Caddy, un usuario `caddy` o algo escuchando en el 80 o el 443: no es para un servidor de verdad. La instalación de prueba vive en `/var/lib/opswatch-deploy-test`, no en `/tmp`: la unidad de Caddy usa `PrivateTmp` y no vería la clave de staging. `down` quita el Caddy solo si lo puso la prueba. Necesita además `unzip`.
- Los checks corren en paralelo, cada uno con su salida en `$DEPLOY_TEST_STATE/out/` (por defecto `/tmp/opswatch-deploy-test`). Uno que cambie algo global (reiniciar Docker, por ejemplo) lleva `# deploy-check: alone` en sus primeras líneas y corre solo y al final. Un check nuevo es un fichero nuevo en `checks/`.
- Espera por condición (`--wait`, healthchecks y consultas repetidas), nunca por tiempo fijo.

| Check | Qué vigila |
|---|---|
| `secrets.sh` | Ficheros `0400` del UID 10001 y con el formato que acepta la aplicación; `gen-secrets.sh` no sobrescribe; la aplicación los lee desde `/run/secrets/`; ningún secreto en `docker inspect` ni en el entorno de la aplicación o de PostgreSQL |
| `proxy.sh` | Readiness a través del Caddy del sistema; ningún puerto publicado; HTTP a HTTPS y HSTS; `/actuator/*` cerrado; la clave de staging (cabecera, cookie y `/__access`); que ni ella ni el token de la baja de un clic quedan en el registro (el journal de Caddy); la aplicación solo se fía del gateway de su red, y la IP desde la que le llega Caddy es esa; con un `X-Forwarded-For` falso el límite de login sigue contando la IP real, y un cliente con otra IP real (`127.0.0.2`) no queda limitado. Con otro Caddy aparte, staging sin la clave en el servidor (el fichero falta o está vacío) da `403` en las tres entradas, y en rojo, sin la guarda de la plantilla, abre |
| `mail.sh` | Un registro en cada entorno entrega el email de verificación a un SMTP con STARTTLS obligatorio y autenticación |
| `egress.sh` (corre sola) | Los rangos de `egress-firewall.sh` son los de `IpRangeClassifier`. Sin las reglas, desde la aplicación de cada entorno responden la metadata (la real si el runner la tiene, y si no una simulada en `169.254.169.254`), el gateway de `edge` y el de `data` (con un servicio escuchando en el host) y una red privada (un `ip netns` con un par veth y una IP `10.x`); con ellas, ninguno, y tampoco otra red de Docker (a un contenedor suyo lo para Docker antes; al resto de esa red, una IP sin contenedor, lo descarta la regla de OpsWatch, y su contador sube). Siguen funcionando internet, DNS, PostgreSQL, el SMTP de prueba y la readiness a través de Caddy. `apply` dos veces deja las mismas reglas, y `check` falla si se rompe cada cosa que vigila. Repite todo tras `systemctl restart docker`, con la unidad instalada de verdad y las reglas quitadas antes: la unidad las pone otra vez antes de que arranque `dockerd`. Con la unidad rota (un parche en `/run` que hace fallar `ExecStart`), Docker arranca igual, no corre ningún contenedor de OpsWatch (sin reglas no sale ninguno) y el vigilante aplica las reglas y lo levanta. `check` falla con una regla ajena delante de `DOCKER-USER` en `FORWARD`, con una red sin su bridge y con Docker caído (con un `docker` de pega, sin tocar las redes de la pila). Los contenedores de la aplicación no tienen ninguna dirección IPv6, tampoco en `lo` |
| `backup.sh` (corre solo) | Restaura sobre staging, así que no comparte la pila con nadie. Copia con escrituras en marcha, subida, descarga y restauración con los mismos datos; el objeto subido solo lo abren las claves del servidor y de Ricardo; una copia cortada, alterada o vieja hace fallar `restore-check.sh` y avisa; retención de 7, 4 y 5 sin tocar ficheros ajenos; una subida que falla no borra nada; ningún volcado en claro en disco; las unidades de systemd; y `disk-check.sh` avisa si faltan las reglas del firewall de salida |
| `gate.sh` (corre solo) | La puerta SSH con un `sshd` real: rechaza shell, `scp`, `sftp`, inyección, peticiones mal formadas, el otro entorno, reenvíos y `sudo` a otra cosa, sin llegar a ejecutar `deploy.sh`, y traduce los códigos de salida ([detalle](ci-cd.md#otros-workflows)) |
| `deploy.sh` (corre solo) | `deploy.sh` con una aplicación falsa: versión buena, versión que no queda lista, hash, copia y firewall, un entorno parado a propósito (13), `rollback` (en amd64, también a la v0.5.0; en arm64, a una versión falsa, porque las imágenes anteriores a OW-062 no existen para esa arquitectura), cortes a medias y dos despliegues a la vez |
| `promote.sh` | Los tags `X.Y.Z` y `X.Y` sobre el mismo digest, contra el registro de pruebas, y las condiciones de git de `release.yml` |
| `smoke.sh` (corre solo) | El smoke de `e2e/smoke` contra los dos entornos a través de Caddy, y que falla cuando algo de lo que vigila no se cumple |
| `neighbour.sh` (corre solo) | **La regla que manda: OpsWatch no tumba a sus vecinos.** Un vecino de verdad (un contenedor con `unless-stopped` y un sitio suyo en el mismo Caddy, más otras versiones de `age` y `rclone` en `/usr/local/bin`) tiene que seguir igual durante: el instalador y las herramientas (`install-tools.sh` instala en `/opt/opswatch/tools` y se niega a escribir en `/usr/local/bin`, también si se le pasa a mano); un sitio de Caddy no válido, que choca con otro, o un `Caddyfile` que ya no valida (`caddy-site.sh` no cambia nada, no recarga, y una recarga que falla deja los ficheros como estaban); `remove` deja `/etc/caddy` como antes; sin clave de staging válida no instala; un firewall roto con Docker reiniciado (Docker arranca, el vecino vuelve y OpsWatch no corre); un `stop`; y la retirada completa de OpsWatch. Un escáner estático comprueba que ningún script de `deploy/bin` reinicia o para Docker o Caddy, escribe en `/usr/local/bin`, toca `sshd`, borra volúmenes o redes ni hace `prune`. Cada control, también en rojo |
| `supervise.sh` (corre solo) | El vigilante sobre staging (producción es el testigo): con todo en marcha no dice nada y es barato; una aplicación o una base caída se levantan; tras reiniciar Docker no queda nada en marcha y `ensure` lo levanta; la marca de `stop` impide que el vigilante o `deploy.sh` (13, también `rollback`) lo levanten, y `start` la quita; con el candado de un despliegue tomado, o sin `image.env`, no hace nada; un firewall quitado se vuelve a aplicar, y uno que no se puede aplicar para los contenedores del entorno y sale con 1; con Docker que no responde sale con 1 sin tocar nada. Cada control, también en rojo |
| `limits.sh` (corre solo) | Los topes están puestos en el Compose y en los contenedores que corren (CPU, procesos, `oom_score_adj`, memoria, `restart: "no"`, ningún puerto publicado, la IP fija con su gateway), cada uno también en rojo; y tras tres despliegues buenos de staging quedan las imágenes de la actual y de la anterior, no la primera, sin tocar las de otros repositorios |

Límites de la prueba: no ejecuta `release.yml` (no hay environments ni servidor), no comprueba que Let's Encrypt emita (usa la CA interna), ni que `smtp.resend.com` acepte el correo, ni el comportamiento con el DNS real del servidor, ni el Caddy y el firewall del servidor real con sus demás servicios, ni un reinicio del servidor entero (el de Docker sí, en `egress.sh`, `supervise.sh` y `neighbour.sh`). Todo eso es de la F4 (OW-060): **sin probar**.

### Copias de seguridad

Estado: implementado en OW-058, probado en un runner con un remoto local. R2, el servidor real y la restauración en otra máquina son de la F4 (OW-060). El diseño está en [database-design](../database/database-design.md#12-copias-de-seguridad-fase-6) y el riesgo en R-17 del [registro](../roadmap/risk-register.md).

**Qué hace.**

- `backup.sh <staging|prod> [daily|predeploy]`: `pg_dump -Fc` dentro del contenedor de PostgreSQL (se localiza por las etiquetas de Compose), en streaming a `age`: ningún volcado sin cifrar toca el disco. Deja en `/var/backups/opswatch/<entorno>/<clase>/` dos ficheros, `<AAAAMMDDTHHMMSSZ>.dump.age` y `<AAAAMMDDTHHMMSSZ>.json.age`, cifrados para los dos destinatarios, y los sube a `<remoto>/<entorno>/<clase>/`. La clase es `daily`, `weekly` (la primera copia diaria de cada semana ISO va también ahí) o `predeploy`.
- **El manifiesto** (el `.json.age`) lleva la versión de Flyway, el recuento exacto de filas de cada tabla, el SHA-256 del `.dump.age` y el digest de la imagen desplegada. Los recuentos salen del **mismo snapshot** que el volcado (`pg_export_snapshot` en una sesión `REPEATABLE READ` que sigue abierta mientras dura el volcado): la base recibe escrituras mientras se copia, y contar después daría números que la copia no tiene.
- **Orden de la subida:** primero el volcado y al final el manifiesto, y cada subida se comprueba descargándola (`rclone check --download`). Sin manifiesto, una copia no está completa y nadie la usa: ni `restore.sh`, ni `restore-check.sh`, ni la retención la cuentan.
- **Si la sesión del snapshot se corta** (PostgreSQL se reinicia, alguien la termina): antes de que `pg_dump` importe el snapshot, `pg_dump` falla y `backup.sh` sale con error, avisa a `/fail` y no deja ni `.partial` ni copia; después, la copia es válida (los recuentos ya se habían leído en esa sesión y `pg_dump` ya tenía su snapshot) y, si la sesión ya había terminado al cerrarla, queda un aviso en el registro.
- **Retención**, en el servidor y en el remoto: 7 diarias, 4 semanales y 5 de `predeploy`. Se borra solo después de una subida comprobada, solo ficheros con nombre de copia (lo demás no se toca) y nunca la copia recién hecha. Una subida que falla da error y no borra nada.
- **Un solo trabajo a la vez por entorno** (`flock`): una copia `predeploy` que llega mientras corre la diaria espera hasta 15 minutos. Cualquier fallo sale con un código distinto de cero: `deploy.sh` llama a `backup.sh prod predeploy` y detiene el despliegue si falla (12).
- **Dos copias en el mismo segundo.** El nombre es la hora UTC al segundo, y dos copias seguidas son legítimas (la diaria y una lanzada a mano). Con el candado tomado, si el nombre ya existe en esa clase, en local o en el remoto, `backup.sh` espera al segundo siguiente (hasta 15 s; `BACKUP_STEM_WAIT_SECONDS`) y nunca pisa una copia: `rclone copyto --immutable` rechaza sobrescribir. El formato del nombre no cambia.
- `restore-check.sh <entorno>`: baja la última copia diaria completa y la restaura en un PostgreSQL desechable (la misma imagen, por digest, que `compose.yml`; `--network none`; no toca la base real; se borra siempre al acabar). Falla si la copia tiene más de 48 h, está cortada o alterada, no se abre con la clave del servidor, `pg_restore` falla, el historial de Flyway no está completo o tiene migraciones fallidas, o los recuentos no coinciden con el manifiesto.
- `disk-check.sh`: avisa si pasa del 80 % (`BACKUP_DISK_THRESHOLD`) el sistema de ficheros de `/`, el de los datos de Docker o el de las copias, y también si `egress-firewall.sh check` falla: otro programa puede quitar las [reglas de salida](#firewall-de-salida) con el servidor en marcha. No las repone: el aviso dice qué falta, y `egress-firewall.sh apply` las vuelve a poner.
- **Avisos** al estilo de Healthchecks.io, una URL por trabajo (`HC_BACKUP_URL`, `HC_RESTORE_CHECK_URL`, `HC_DISK_URL`): `<url>/start` al empezar, `<url>` al acabar bien y `<url>/fail` con el motivo si falla. El motivo no lleva secretos ni lo que dice rclone, y la URL no sale en los registros. Un aviso que no sale no hace fallar un trabajo que fue bien: queda en el registro. Sin URL, los scripts funcionan y lo dicen.

**Cifrado.** Dos destinatarios, y los scripts se niegan a seguir con menos: la clave del servidor (`/etc/opswatch/backup.agekey`, para que `restore-check.sh` abra las copias) y la de Ricardo (la privada en su gestor de contraseñas, nunca en el servidor). Cada script comprueba además que la clave del servidor es una de las destinatarias: una copia que el servidor no pudiera abrir no se hace. Las claves son las clásicas (`age1…`, con `age-keygen -pq=false`): age 1.4 genera por defecto claves poscuánticas (`age1pq1…`), que las versiones antiguas de `age` no abren, y no deja mezclar las dos familias en un fichero.

**Qué no recupera una copia.** Los headers de los monitores van cifrados en la base con la clave `opswatch.security.encryption.keys.0`. Sin el paquete de secretos (esas claves, la de huella y la JWT, cifrado y guardado fuera del servidor) la copia se restaura, pero esos valores no se pueden descifrar. El RPO es de 24 h: lo escrito desde la última copia diaria se pierde.

#### Puesta en marcha

Requisitos: Docker, `jq`, `curl`, `flock`, `unzip` y systemd, y haber ejecutado `install.sh`. `age` y `rclone` van en `/opt/opswatch/tools`: los scripts de OpsWatch (`backup.sh`, `restore.sh`, `restore-check.sh`, `deploy.sh`) lo ponen el primero en su `PATH`, y nada más del servidor los ve. Como root:

```bash
# 1. age y rclone, en /opt/opswatch/tools (nunca en /usr/local/bin, que es de los demás servicios), con la suma de cada descarga
#    comprobada (si no coincide, no instala nada)
sudo bash /opt/opswatch/bin/install-tools.sh

# 2. La clave del servidor. Se imprime su clave pública; la de Ricardo se genera en su máquina con el mismo comando y su
#    privada va al gestor de contraseñas
sudo /opt/opswatch/tools/age-keygen -pq=false -o /etc/opswatch/backup.agekey && sudo chmod 0400 /etc/opswatch/backup.agekey
sudo /opt/opswatch/tools/age-keygen -y /etc/opswatch/backup.agekey

# 3. La configuración, a partir del ejemplo del repositorio: remoto, destinatarios (las dos claves públicas) y las tres URL de aviso
sudo install -m 0400 -o root -g root deploy/env/backup.env.example /etc/opswatch/backup.env
sudoedit /etc/opswatch/backup.env

# 4. Una copia a mano y su prueba, antes de activar los timers
sudo /opt/opswatch/bin/backup.sh prod daily
sudo /opt/opswatch/bin/restore-check.sh prod
```

`backup.env` es un script de shell (valores entre comillas), `0400` y de root: los scripts se niegan a cargarlo con otros permisos. El remoto `r2` se describe con variables `RCLONE_CONFIG_R2_*`, sin fichero de configuración de rclone. El token de R2 debe alcanzar solo el bucket `opswatch-respaldos` (lectura y escritura de objetos), y `NO_CHECK_BUCKET` evita que rclone intente crearlo, que un token de un solo bucket no puede.

**Activar los timers: solo para `prod`.** Las copias de staging no valen la pena, y sus unidades no se activan. `install.sh` deja las unidades en `/opt/opswatch/systemd/`; se enlazan una vez y se activan por entorno:

```bash
sudo systemctl link /opt/opswatch/systemd/opswatch-backup@.service /opt/opswatch/systemd/opswatch-backup@.timer \
  /opt/opswatch/systemd/opswatch-restore-check@.service /opt/opswatch/systemd/opswatch-restore-check@.timer \
  /opt/opswatch/systemd/opswatch-disk-check.service /opt/opswatch/systemd/opswatch-disk-check.timer
sudo systemctl enable --now opswatch-backup@prod.timer opswatch-restore-check@prod.timer opswatch-disk-check.timer
systemctl list-timers 'opswatch-*'
```

| Unidad | Cuándo | Qué corre |
|---|---|---|
| `opswatch-backup@prod.timer` | Cada día a las 03:15 UTC (`Persistent`) | `backup.sh prod daily` |
| `opswatch-restore-check@prod.timer` | Los domingos a las 05:00 UTC (`Persistent`) | `restore-check.sh prod` |
| `opswatch-disk-check.timer` | Cada hora | `disk-check.sh` (disco y firewall de salida) |

Los tres servicios corren con `UMask=0077`. Tras un cambio en las unidades (`install.sh` las actualiza en `/opt/opswatch/systemd/`), `sudo systemctl daemon-reload`. El registro de una ejecución: `journalctl -u 'opswatch-backup@prod'`.

En Healthchecks.io, tres comprobaciones con su periodo y su margen: la copia diaria (1 día), la prueba de restauración (7 días) y el disco (1 hora). La de la copia es la que avisa si el servidor dejó de copiar sin fallar.

#### Restaurar

**En el mismo servidor, la última copia** (sustituye la base del entorno):

```bash
sudo /opt/opswatch/bin/restore.sh prod latest            # o <AAAAMMDDTHHMMSSZ>, o daily/<…>, weekly/<…>, predeploy/<…>
```

`latest` es la copia completa más reciente, diaria o de `predeploy`. Descarga la copia, comprueba el SHA-256 del manifiesto, muestra qué va a restaurar y pide escribir `restaurar prod`. Después:

1. restaura en una base **nueva** (`opswatch_restaurada_<fecha>`) con `pg_restore --exit-on-error`, sin parar nada;
2. compara el historial de Flyway y los recuentos con el manifiesto;
3. solo entonces detiene la aplicación, renombra la base actual a `opswatch_antes_<fecha>` y la restaurada a `opswatch` (en una sola transacción) y arranca la aplicación.

Si algo falla antes del paso 3, la base actual y la aplicación siguen como estaban. **Nunca borra la base anterior:** al final imprime el comando (`DROP DATABASE "opswatch_antes_<fecha>"`) y lo ejecuta una persona cuando ya no hace falta. Para deshacer el cambio, con la aplicación detenida, se renombran las dos bases al revés. `--yes` omite la confirmación (lo usan las pruebas) y `--key <fichero>` usa otra clave de age que la del servidor.

**En otra máquina** (el servidor se perdió), con la clave de Ricardo:

1. Alta de la máquina como en [El servidor](#el-servidor): Docker, Caddy, `install.sh`, `install-tools.sh`.
2. Los secretos: del paquete de secretos, los ficheros de `/etc/opswatch/prod/secrets/` (clave de cifrado, huella y JWT). `gen-secrets.sh prod` genera solo los que falten y nunca sobrescribe.
3. `/etc/opswatch/backup.env`, con las credenciales de R2 y las dos claves públicas, y la clave privada de Ricardo en un fichero `0400` (`/root/ricardo.key`, por ejemplo).
4. PostgreSQL en marcha, sin la aplicación: `cd /opt/opswatch/prod && docker compose --env-file opswatch.env --env-file image.env up -d --wait postgres`.
5. `sudo /opt/opswatch/bin/restore.sh prod latest --key /root/ricardo.key`. Con una base vacía no hay aplicación que detener: restaura y cambia la base.
6. La aplicación: `docker compose … up -d --wait`.

**A mano, solo con `age` y `pg_restore`** (sin estos scripts, con una copia descargada del bucket por cualquier medio):

```bash
age -d -i ricardo.key 20261222T031500Z.json.age           # el manifiesto (JSON): versión de Flyway, filas, SHA-256 del volcado
sha256sum 20261222T031500Z.dump.age                         # debe ser el dump_sha256 del manifiesto
docker exec postgres-prod psql -U opswatch -d postgres -c 'CREATE DATABASE opswatch_nueva'
age -d -i ricardo.key 20261222T031500Z.dump.age | docker exec -i postgres-prod pg_restore --exit-on-error -U opswatch -d opswatch_nueva
```

`postgres-prod` es el contenedor de PostgreSQL (`docker ps --filter label=com.docker.compose.service=postgres`). El resto, como en el apartado anterior: comparar con el manifiesto, detener la aplicación y renombrar las bases.

#### Qué prueba y qué no

`checks/backup.sh` (tabla de arriba) cubre todo lo anterior contra el PostgreSQL de staging y un remoto local de rclone. No prueba R2 (las credenciales, el comportamiento de un bucket de verdad ni el tamaño de una copia real), ni el servidor real ni Healthchecks.io: eso es de la F4. `rclone check --download` baja de nuevo cada objeto subido: con R2 no cuesta salida, y con una base grande añade tiempo a la copia.

## Escaneo

- Trivy analiza la imagen en CI tras el build. La build falla con vulnerabilidades `CRITICAL` o `HIGH` que tengan corrección disponible ([CI/CD](ci-cd.md)).
- Dependabot vigila las imágenes base fijadas por digest.
