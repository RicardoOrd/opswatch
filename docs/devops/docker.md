# Docker

Estado: implementado (OW-004, OW-009, OW-051 y OW-056 a OW-059) · Última revisión: 2026-12-22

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
| `ExitOnOutOfMemoryError` | Ante un OOM, el contenedor muere y Docker lo reinicia, en lugar de quedar zombi |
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

Estado: implementado en OW-056, con el firewall de salida de OW-057, las copias de OW-058 y el despliegue por SSH de OW-059 (`gate.sh`, `deploy.sh` y `release.yml`, en [CI/CD](ci-cd.md#pipeline-de-despliegue-fase-6)). Falta OW-060, el alta del servidor, con su usuario de CI, su `sudoers` y sus claves; nada de esto ha corrido todavía en un servidor ([plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md), [ADR-015](../adr/ADR-015-deployment.md)).

Cómo se opera (alta del servidor, despliegue, rollback, restauración, rotación de secretos e incidentes): [runbook](runbook.md).

Ficheros, todos en [`deploy/`](../../deploy):

| Fichero | Qué es |
|---|---|
| `compose.yml` | Un entorno: aplicación y PostgreSQL. El mismo para `staging` y `prod` |
| `env/staging.env`, `env/prod.env`, `env/caddy.env` | Lo que cambia entre entornos, sin secretos |
| `caddy/compose.yml`, `caddy/Caddyfile` | Caddy, el único que publica puertos |
| `bin/install.sh`, `bin/gen-secrets.sh`, `bin/deploy-hash.sh` | Instalar en el servidor, generar secretos y calcular el hash de `deploy/` |
| `bin/gate.sh`, `bin/deploy.sh` | El comando forzado de la clave SSH de CI y lo que ejecuta: desplegar, volver atrás y el estado ([CI/CD](ci-cd.md#por-ssh-con-un-comando-forzado)) |
| `ssh/sudoers`, `ssh/authorized_keys.example` | Lo que el alta del servidor activa para el usuario de CI ([más abajo](#el-usuario-de-ci)) |
| `bin/egress-firewall.sh`, `systemd/opswatch-egress-firewall.service` | El firewall de salida y la unidad que lo aplica ([más abajo](#firewall-de-salida)) |
| `bin/backup.sh`, `bin/restore.sh`, `bin/restore-check.sh`, `bin/disk-check.sh` | Copia cifrada, restauración, prueba de restauración y aviso de disco y de firewall ([copias de seguridad](#copias-de-seguridad)) |
| `bin/install-tools.sh`, `bin/backup-lib.sh` | Instalar age y rclone con la suma fijada, y las funciones comunes de los cuatro anteriores |
| `env/backup.env.example` | La configuración de las copias, sin valores reales. `install.sh` no la instala |
| `systemd/` | Además de la del firewall, las unidades y los timers de las copias, de la prueba de restauración y del disco |
| `test/run.sh`, `test/checks/*.sh`, `test/fake-app/`, `test/registry/` | La prueba en un runner ([más abajo](#prueba-en-un-runner)) |

### El servidor

`install.sh` lo copia a estas rutas. Lo ejecuta una persona, como root. No instala paquetes, no abre puertos ni crea usuarios: eso es el alta del servidor (OW-060).

| Ruta | Contenido | Permisos |
|---|---|---|
| `/opt/opswatch/bin/` | Los scripts de `deploy/bin/` | root |
| `/opt/opswatch/caddy/` | `compose.yml`, `Caddyfile` y `caddy.env` | root |
| `/opt/opswatch/{staging,prod}/` | `compose.yml` y `opswatch.env`. `deploy.sh` escribe `image.env`, `previous.env` y `deploying.env` (el [estado del despliegue](ci-cd.md#deploysh)), y `install.sh` no los toca | root |
| `/opt/opswatch/ssh/` | `sudoers` y `authorized_keys.example`: copias de `deploy/ssh/`, que no se activan solas | root |
| `/var/log/opswatch/` | El detalle de cada despliegue, `deploy-<entorno>-<fecha>.log`; lo crea `deploy.sh` | `0700`, root; cada fichero `0600`, los 20 últimos por entorno |
| `/opt/opswatch/deploy.sha256` | El hash de `deploy/` del que salió todo lo anterior | root |
| `/etc/opswatch/<entorno>/secrets/` | Un fichero por secreto | Directorio `0700` de root |
| `/etc/opswatch/caddy/staging-key` | La clave que abre staging | `0400`, root |
| `/etc/opswatch/backup.env` | Remoto de las copias, claves públicas de age y avisos (OW-058) | `0400`, root |
| `/etc/opswatch/backup.agekey` | La clave privada de age del servidor (OW-058) | `0400`, root |
| `/opt/opswatch/systemd/` | Las unidades de systemd: el [firewall de salida](#firewall-de-salida) y las [copias](#copias-de-seguridad). Las activa una persona | root |
| `/var/backups/opswatch/<entorno>/` | Copias locales, ya cifradas (OW-058), y el candado del despliegue `.deploy.lock` | `0700`, root |

Es idempotente: con los mismos ficheros no cambia nada, y retira lo que ya no está en `deploy/`. Comprueba antes Docker 25, Compose 2.20 y root, y los lista todos si faltan. Si cambió alguna unidad de systemd, recarga systemd (`daemon-reload`), pero no activa ninguna: el [firewall de salida](#firewall-de-salida) lo activa una persona.

**El hash.** `deploy-hash.sh` suma el SHA-256 de cada fichero de `deploy/` (sin `test/`) y de su ruta, en orden de bytes. No cuenta fechas, permisos ni el fin de línea: sale igual desde un checkout de Windows o de Linux. `deploy.sh` lo compara con el hash de `deploy/` del commit que se despliega y se detiene con el código 11, sin cambiar nada, si difieren.

Puesta en marcha de un entorno, con la imagen en `image.env`:

```bash
# Caddy se une a las redes de los dos entornos: se levantan los dos antes que él
sudo bash deploy/bin/install.sh
# El firewall de salida, una vez y antes de levantar nada: sin él, un contenedor arrancaría sin protección
sudo systemctl enable --now /opt/opswatch/systemd/opswatch-egress-firewall.service
sudo /opt/opswatch/bin/egress-firewall.sh check
sudo /opt/opswatch/bin/gen-secrets.sh staging       # y prod
# La API key de Resend, a mano: se pega, sin Intro, y se cierra con Ctrl+D. El script le deja el dueño y el modo
sudo sh -c 'umask 077; cat > /etc/opswatch/staging/secrets/spring.mail.password'
sudo /opt/opswatch/bin/gen-secrets.sh staging
echo 'OPSWATCH_IMAGE=ghcr.io/ricardoord/opswatch@sha256:<digest>' | sudo tee /opt/opswatch/staging/image.env
cd /opt/opswatch/staging && sudo docker compose --env-file opswatch.env --env-file image.env up -d --wait   # y prod, igual
cd /opt/opswatch/caddy && sudo docker compose --env-file caddy.env up -d --wait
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
- **Sin puertos publicados**, ni la aplicación ni PostgreSQL. Solo Caddy escucha fuera (80 y 443).
- **Endurecida como `app` de `docker-compose.yml`:** `read_only` con `tmpfs: /tmp`, `cap_drop: ALL`, `no-new-privileges` y `stop_grace_period: 40s`. PostgreSQL añade las cinco capacidades que necesita el arranque de su imagen (`CHOWN`, `FOWNER`, `SETUID`, `SETGID` y `DAC_READ_SEARCH`). Esta última es para el `find` del arranque sobre un directorio de datos que ya es de `postgres` y `0700`: sin ella, el primer arranque pasa (el volumen vacío es de root) y cualquier reinicio del contenedor, de Docker o del servidor deja a PostgreSQL en un bucle de `Permission denied`.
- **Dos redes por entorno, sin IPv6.** `edge` (Caddy y aplicación, con salida a internet) y `data` (aplicación y PostgreSQL, `internal: true`). Cada una tiene un **bridge con nombre fijo** (`ow-<entorno>-edge` y `ow-<entorno>-data`, 15 caracteres como máximo: `ow-staging-edge` los usa todos): el firewall de salida casa por interfaz.

  | | `edge` | `data` |
  |---|---|---|
  | Producción | `172.30.61.0/24`, Caddy en la `.2` | `172.30.63.0/24` |
  | Staging | `172.30.62.0/24`, Caddy en la `.2` | `172.30.64.0/24` |

  La mitad alta de cada `edge` (`ip_range`) es para lo que Compose reparte solo, así que la `.2` queda libre para Caddy aunque la aplicación arranque antes.
- **`SERVER_TOMCAT_REMOTEIP_INTERNALPROXIES` es la IP de Caddy con `/32`** (`DEPLOY_CADDY_IP` en el `.env` del entorno). `DeploymentGuardrails` exige la notación CIDR.
- **`dns:` a resolvedores públicos** (1.1.1.1 y 9.9.9.9), en la aplicación y en Caddy. Si el DNS del servidor es una dirección de enlace local o privada, la regla de salida que bloquea la metadata ([OW-057](#firewall-de-salida)) dejaría a la aplicación sin resolver nombres y a Caddy sin renovar certificados.
- **Secretos como ficheros en `/run/secrets/`**, con el nombre de la propiedad (`configtree`). Nada va en variables de entorno: ni `docker inspect` ni `/proc/<pid>/environ` los muestran.
- **Healthcheck de readiness**, cada 2 s mientras arranca (`start_interval`) y cada 30 s después.
- **`restart: unless-stopped`, logs en JSON con rotación** (10 MB y 5 ficheros) y límites de memoria para un servidor de 4 GB:

  | | Aplicación | PostgreSQL | Caddy |
  |---|---|---|---|
  | Producción | 1 GB | 512 MB | 128 MB |
  | Staging | 768 MB | 256 MB | |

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

Las claves de cada entorno se generan en su servidor y no se copian de `secrets/` de desarrollo ([entornos](environments.md#por-qué-no-se-comprueba-la-huella-de-una-clave-de-desarrollo)). Staging genera además `/etc/opswatch/caddy/staging-key`.

### Caddy

`deploy/caddy/` es otro proyecto de Compose (`opswatch-caddy`): atiende a los dos entornos. Se levanta **después** de ellos, porque se une a sus redes `edge`, y llega a cada aplicación por un nombre propio (`app-prod` y `app-staging`, alias de red): las dos redes tienen un servicio `app`.

| Sitio | Publica | Responde `404` |
|---|---|---|
| Producción | Todo hacia la aplicación (8080), y `/actuator/health/readiness` desde el 8081 | El resto de `/actuator` (`info`, `prometheus`, `health`…) |
| Staging | Lo mismo, tras la clave. La readiness queda abierta, para el despliegue | Igual |

- **TLS:** Let's Encrypt, de serie. La variable `CADDY_GLOBAL_OPTIONS` pone una línea en las opciones globales: `local_certs` usa la CA interna de Caddy, que es lo que hacen las pruebas. Los dominios (`DEPLOY_PROD_DOMAIN` y `DEPLOY_STAGING_DOMAIN`) están en `caddy.env`.
- **HSTS** `max-age=31536000; includeSubDomains`, una sola vez (lo comprueba `proxy.sh`).
- **Sin `trusted_proxies`.** Caddy no se fía del `X-Forwarded-*` del cliente y pone el suyo. El DNS de Cloudflare va **sin proxy**: con él, la aplicación vería la IP de Cloudflare.
- **Staging cerrado.** Sin la clave, `403` y `X-Robots-Tag: noindex`. Se manda de tres formas:
  - la cabecera `X-Staging-Key: <clave>`;
  - la cookie `opswatch_staging=<clave>`;
  - desde el navegador, `https://<dominio de staging>/__access?key=<clave>`: Caddy guarda la cookie (`HttpOnly`, `Secure`, `SameSite=Lax`, 30 días) y redirige a `/`. Con `Strict`, los enlaces de los emails de staging darían `403`.

  La clave sale del fichero `/etc/opswatch/caddy/staging-key` (montado como secreto en Caddy). Si el fichero falta, Caddy no arranca, y con él tampoco producción.
- **Registro de accesos sin credenciales.** Caddy oculta `Authorization`, `Cookie` y `Set-Cookie`. El `log` quita además `X-Staging-Key` y los parámetros `key` (la clave de staging) y `token` (el de la baja de un clic, que viaja en la URL por RFC 8058).
- **Sin HTTP/3:** solo se publica el 443 de TCP.
- **Contenedor:** `read_only`, `cap_drop: ALL` más `NET_BIND_SERVICE`, y 128 MB. La imagen está fijada por el digest del índice multiplataforma.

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

- **Cómo se activa.** Una vez, antes de levantar los entornos: `systemctl enable --now /opt/opswatch/systemd/opswatch-egress-firewall.service`. `install.sh` no la activa.
- **La unidad** es `oneshot` con `RemainAfterExit`, va `Before=` de `docker.service`, es `PartOf=` de él y se instala con `RequiredBy=docker.service`. Así las reglas se aplican antes de que Docker arranque ningún contenedor (también cuando lo despierta `docker.socket`) y otra vez cada vez que Docker se reinicia. Va además `After=` de lo que carga las reglas del servidor en el arranque (`ufw`, `netfilter-persistent`, `nftables` y `firewalld`, los que no estén instalados no estorban), que vaciarían o reemplazarían las suyas. No tiene `ExecStop`: parar Docker o el servidor deja las reglas puestas.
- **Falla cerrada.** Como `docker.service` la requiere, si `apply` falla Docker no arranca, ni reiniciándolo ni cuando lo despierta `docker.socket`: no sube ningún contenedor sin reglas. `docker.socket` también queda en fallo, así que un `docker ps` da «cannot connect». El efecto contrario también vale: **parar o reiniciar la unidad para o reinicia Docker**. Para volver a aplicar las reglas a mano se usa `egress-firewall.sh apply`, no `systemctl restart`.
- **Si Docker no arranca por el firewall:**
  1. `systemctl status opswatch-egress-firewall` y `journalctl -u opswatch-egress-firewall -b` dicen por qué falló `apply` (falta `iptables`, otra ejecución colgada del `flock`, el módulo `ip_tables`…).
  2. Se arregla la causa y se prueba con `sudo /opt/opswatch/bin/egress-firewall.sh apply` y `check`.
  3. `sudo systemctl reset-failed docker docker.socket opswatch-egress-firewall && sudo systemctl start docker`. Sin el `reset-failed`, `docker.socket` se queda cerrado por su límite de activaciones y Docker no vuelve.
  4. Quitar la unidad de la ecuación (`systemctl disable`) deja Docker arrancar sin reglas, y los contenedores que estaban en marcha vuelven con él: solo para una emergencia, y parándolos en cuanto Docker responda.
- **Solo toca lo suyo:** las cadenas `OPSWATCH-FORWARD` y `OPSWATCH-INPUT` y un salto a cada una en la primera posición de `DOCKER-USER` y de `INPUT`. Las carga de golpe con `iptables-restore --noflush`, con `iptables -w` y bajo un `flock`. Si `DOCKER-USER` aún no existe (el servidor arranca antes que Docker), la crea.
- **`check`** exige:
  - las cadenas con exactamente sus reglas, y un único salto en la primera posición de `DOCKER-USER` y de `INPUT`;
  - que `FORWARD` pase por `DOCKER-USER` **y que ese salto sea su primera regla**: un `ACCEPT` anterior (ufw, firewalld, un script) deja pasar el tráfico sin llegar a las reglas. Con el backend nftables de Docker no hay salto, y `check` falla. Reiniciar Docker vuelve a poner el salto el primero (comprobado con Docker 29);
  - que cada red `opswatch-<staging|prod>-<edge|data>` que exista use el bridge esperado (`ow-<entorno>-<edge|data>`). Una red creada sin esa opción recibe un bridge automático y queda fuera de las reglas sin que nada lo diga; se arregla recreándola desde `deploy/compose.yml`. Las redes que todavía no existen no son un fallo;
  - que Docker responda: si no, `check` falla y lo dice.

  Lo ejecuta cada hora `disk-check.sh`, que avisa al vigilante externo si falla ([copias de seguridad](#copias-de-seguridad)). `deploy.sh` lo ejecuta además antes de cada despliegue.
- **IPv6.** El servicio `app` lo apaga del todo (`sysctls: net.ipv6.conf.all.disable_ipv6`): hubo versiones de Docker (CVE-2024-32473, en la 26.0) que dejaban una dirección `fe80::` en redes sin IPv6, y con ella se llega al host sin pasar por ninguna regla.
- **Límites:** solo IPv4 (sin reglas de `ip6tables`); recargar `firewalld` o vaciar `iptables` a mano quita las reglas; y OpsWatch no puede vigilar sitios de su propio servidor. Detalle y razones: [capa 6](../security/ssrf-protection.md#capa-6-red-infraestructura).

### Prueba en un runner

`deploy/test/run.sh` levanta lo anterior en un Linux limpio con Docker: instala `deploy/` con `install.sh` bajo un directorio de pruebas, genera los secretos con `gen-secrets.sh`, arranca los dos entornos a la vez detrás de Caddy (certificado interno) y un Mailpit con STARTTLS y autenticación obligatorios. Después ejecuta `deploy/test/checks/*.sh` a la vez y resume el resultado.

```bash
docker build -t opswatch:deploy-check .
sudo env OPSWATCH_IMAGE=opswatch:deploy-check bash deploy/test/run.sh          # todo, y limpia al terminar
sudo env OPSWATCH_IMAGE=opswatch:deploy-check bash deploy/test/run.sh up       # solo levantar la pila
sudo bash deploy/test/run.sh checks                                        # solo los checks, con la pila en pie
sudo bash deploy/test/run.sh down                                          # quitar todo lo de la prueba
```

- La imagen llega construida: es un paso aparte del workflow, con caché.
- `up` aplica el firewall de salida antes de levantar los entornos y `down` lo quita, así que todos los checks corren con él puesto. Necesita además `iptables`, `python3` e `ip`, y se niega a empezar si ya existen las cadenas `OPSWATCH-*`.
- `up` levanta también un registro local (`registry:3.1.4` por digest, en `127.0.0.1:15000`, proyecto `opswatch-test`) y exporta `TEST_REGISTRY`: ahí las imágenes de prueba tienen digest, que es lo que pide `deploy.sh`. Solo existe para las pruebas.
- Se niega a empezar si ya hay proyectos de Compose con los nombres de los entornos o algo escucha en el 80 o el 443. No es para un servidor de verdad.
- Los checks corren en paralelo, cada uno con su salida en `$DEPLOY_TEST_STATE/out/` (por defecto `/tmp/opswatch-deploy-test`). Uno que cambie algo global (reiniciar Docker, por ejemplo) lleva `# deploy-check: alone` en sus primeras líneas y corre solo y al final. Un check nuevo es un fichero nuevo en `checks/`.
- Espera por condición (`--wait`, healthchecks y consultas repetidas), nunca por tiempo fijo.

| Check | Qué vigila |
|---|---|
| `secrets.sh` | Ficheros `0400` del UID 10001 y con el formato que acepta la aplicación; `gen-secrets.sh` no sobrescribe; la aplicación los lee desde `/run/secrets/`; ningún secreto en `docker inspect` ni en el entorno de la aplicación o de PostgreSQL |
| `proxy.sh` | Readiness a través de Caddy; ningún puerto publicado; HTTP a HTTPS y HSTS; `/actuator/*` cerrado; la clave de staging (cabecera, cookie y `/__access`); que ni ella ni el token de la baja de un clic quedan en el registro; la IP de Caddy coincide con la que acepta la aplicación; con un `X-Forwarded-For` falso el límite de login sigue contando la IP real, y un cliente con otra IP real no queda limitado |
| `mail.sh` | Un registro en cada entorno entrega el email de verificación a un SMTP con STARTTLS obligatorio y autenticación |
| `egress.sh` (corre sola) | Los rangos de `egress-firewall.sh` son los de `IpRangeClassifier`. Sin las reglas, desde la aplicación de cada entorno responden la metadata (la real si el runner la tiene, y si no una simulada en `169.254.169.254`), el gateway de `edge` y el de `data` (con un servicio escuchando en el host) y una red privada (un `ip netns` con un par veth y una IP `10.x`); con ellas, ninguno, y tampoco otra red de Docker (a un contenedor suyo lo para Docker antes; al resto de esa red, una IP sin contenedor, lo descarta la regla de OpsWatch, y su contador sube). Siguen funcionando internet, DNS, PostgreSQL, el SMTP de prueba y la readiness a través de Caddy. `apply` dos veces deja las mismas reglas, y `check` falla si se rompe cada cosa que vigila. Repite todo tras `systemctl restart docker`, con la unidad instalada de verdad y las reglas quitadas antes: la unidad las pone otra vez antes de que arranque `dockerd`. Con la unidad rota (un parche en `/run` que hace fallar `ExecStart`), Docker no arranca ni reiniciándolo ni por `docker.socket`, no corre ningún contenedor, y al arreglarla vuelve todo con las reglas puestas. `check` falla con una regla ajena delante de `DOCKER-USER` en `FORWARD`, con una red sin su bridge y con Docker caído (con un `docker` de pega, sin tocar las redes de la pila). Los contenedores de la aplicación no tienen ninguna dirección IPv6, tampoco en `lo` |
| `backup.sh` (corre solo) | Restaura sobre staging, así que no comparte la pila con nadie. Copia con escrituras en marcha, subida, descarga y restauración con los mismos datos; el objeto subido solo lo abren las claves del servidor y de Ricardo; una copia cortada, alterada o vieja hace fallar `restore-check.sh` y avisa; retención de 7, 4 y 5 sin tocar ficheros ajenos; una subida que falla no borra nada; ningún volcado en claro en disco; las unidades de systemd; y `disk-check.sh` avisa si faltan las reglas del firewall de salida |
| `gate.sh` (corre solo) | La puerta SSH con un `sshd` real: rechaza shell, `scp`, `sftp`, inyección, peticiones mal formadas, el otro entorno, reenvíos y `sudo` a otra cosa, sin llegar a ejecutar `deploy.sh`, y traduce los códigos de salida ([detalle](ci-cd.md#otros-workflows)) |
| `deploy.sh` (corre solo) | `deploy.sh` con una aplicación falsa: versión buena, versión que no queda lista, hash, copia y firewall, `rollback` (también a la v0.5.0), cortes a medias y dos despliegues a la vez |
| `promote.sh` | Los tags `X.Y.Z` y `X.Y` sobre el mismo digest, contra el registro de pruebas, y las condiciones de git de `release.yml` |
| `smoke.sh` (corre solo) | El smoke de `e2e/smoke` contra los dos entornos a través de Caddy, y que falla cuando algo de lo que vigila no se cumple |

Límites de la prueba: no ejecuta `release.yml` (no hay environments ni servidor), no comprueba que Let's Encrypt emita (usa la CA interna), ni que `smtp.resend.com` acepte el correo, ni el comportamiento con el DNS real del servidor. Eso es de la F4.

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

Requisitos: Docker, `jq`, `curl`, `flock`, `unzip` y systemd, y haber ejecutado `install.sh`. Como root:

```bash
# 1. age y rclone, con la suma de cada descarga comprobada (si no coincide, no instala nada)
sudo bash /opt/opswatch/bin/install-tools.sh

# 2. La clave del servidor. Se imprime su clave pública; la de Ricardo se genera en su máquina con el mismo comando y su
#    privada va al gestor de contraseñas
sudo age-keygen -pq=false -o /etc/opswatch/backup.agekey && sudo chmod 0400 /etc/opswatch/backup.agekey
sudo age-keygen -y /etc/opswatch/backup.agekey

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

1. Alta de la máquina como en [El servidor](#el-servidor): Docker, `install.sh`, `install-tools.sh`.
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
