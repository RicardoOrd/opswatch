# Docker

Estado: implementado (OW-004, OW-009, OW-051 y OW-056) · Última revisión: 2026-12-21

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

Estado: implementado en OW-056. Quedan para OW-057 a OW-060 el firewall de salida, las copias, el despliegue por SSH y el alta del servidor ([plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md), [ADR-015](../adr/ADR-015-deployment.md)).

Ficheros, todos en [`deploy/`](../../deploy):

| Fichero | Qué es |
|---|---|
| `compose.yml` | Un entorno: aplicación y PostgreSQL. El mismo para `staging` y `prod` |
| `env/staging.env`, `env/prod.env`, `env/caddy.env` | Lo que cambia entre entornos, sin secretos |
| `caddy/compose.yml`, `caddy/Caddyfile` | Caddy, el único que publica puertos |
| `bin/install.sh`, `bin/gen-secrets.sh`, `bin/deploy-hash.sh` | Instalar en el servidor, generar secretos y calcular el hash de `deploy/` |
| `bin/egress-firewall.sh`, `systemd/opswatch-egress-firewall.service` | El firewall de salida y la unidad que lo aplica ([más abajo](#firewall-de-salida)) |
| `test/run.sh`, `test/checks/*.sh` | La prueba en un runner ([más abajo](#prueba-en-un-runner)) |

### El servidor

`install.sh` lo copia a estas rutas. Lo ejecuta una persona, como root. No instala paquetes, no abre puertos ni crea usuarios: eso es el alta del servidor (OW-060).

| Ruta | Contenido | Permisos |
|---|---|---|
| `/opt/opswatch/bin/` | Los scripts de `deploy/bin/` | root |
| `/opt/opswatch/systemd/` | Las unidades de systemd (el firewall de salida) | root |
| `/opt/opswatch/caddy/` | `compose.yml`, `Caddyfile` y `caddy.env` | root |
| `/opt/opswatch/{staging,prod}/` | `compose.yml` y `opswatch.env`. El despliegue añade `image.env` (OW-059) | root |
| `/opt/opswatch/deploy.sha256` | El hash de `deploy/` del que salió todo lo anterior | root |
| `/etc/opswatch/<entorno>/secrets/` | Un fichero por secreto | Directorio `0700` de root |
| `/etc/opswatch/caddy/staging-key` | La clave que abre staging | `0400`, root |
| `/var/backups/opswatch/<entorno>/` | Copias locales, ya cifradas (OW-058) | `0700`, root |

Es idempotente: con los mismos ficheros no cambia nada, y retira lo que ya no está en `deploy/`. Comprueba antes Docker 25, Compose 2.20 y root, y los lista todos si faltan. Si cambió alguna unidad de systemd, recarga systemd (`daemon-reload`), pero no activa ninguna: el [firewall de salida](#firewall-de-salida) lo activa una persona.

**El hash.** `deploy-hash.sh` suma el SHA-256 de cada fichero de `deploy/` (sin `test/`) y de su ruta, en orden de bytes. No cuenta fechas, permisos ni el fin de línea: sale igual desde un checkout de Windows o de Linux. El despliegue (OW-059) lo compara con el del tag y se detiene si difieren.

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
  4. Quitar la unidad de la ecuación (`systemctl disable`) deja Docker arrancar sin reglas: solo para una emergencia, y con los entornos parados.
- **Solo toca lo suyo:** las cadenas `OPSWATCH-FORWARD` y `OPSWATCH-INPUT` y un salto a cada una en la primera posición de `DOCKER-USER` y de `INPUT`. Las carga de golpe con `iptables-restore --noflush`, con `iptables -w` y bajo un `flock`. Si `DOCKER-USER` aún no existe (el servidor arranca antes que Docker), la crea.
- **`check`** exige:
  - las cadenas con exactamente sus reglas, y un único salto en la primera posición de `DOCKER-USER` y de `INPUT`;
  - que `FORWARD` pase por `DOCKER-USER` **y que ese salto sea su primera regla**: un `ACCEPT` anterior (ufw, firewalld, un script) deja pasar el tráfico sin llegar a las reglas. Con el backend nftables de Docker no hay salto, y `check` falla. Reiniciar Docker vuelve a poner el salto el primero (comprobado con Docker 29);
  - que cada red `opswatch-<staging|prod>-<edge|data>` que exista use el bridge esperado (`ow-<entorno>-<edge|data>`). Una red creada sin esa opción recibe un bridge automático y queda fuera de las reglas sin que nada lo diga; se arregla recreándola desde `deploy/compose.yml`. Las redes que todavía no existen no son un fallo;
  - que Docker responda: si no, `check` falla y lo dice.

  OW-059 lo ejecutará antes de cada despliegue.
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
- Se niega a empezar si ya hay proyectos de Compose con los nombres de los entornos o algo escucha en el 80 o el 443. No es para un servidor de verdad.
- Los checks corren en paralelo, cada uno con su salida en `$DEPLOY_TEST_STATE/out/` (por defecto `/tmp/opswatch-deploy-test`). Uno que cambie algo global (reiniciar Docker, por ejemplo) lleva `# deploy-check: alone` en sus primeras líneas y corre solo y al final. Un check nuevo es un fichero nuevo en `checks/`.
- Espera por condición (`--wait`, healthchecks y consultas repetidas), nunca por tiempo fijo.

| Check | Qué vigila |
|---|---|
| `secrets.sh` | Ficheros `0400` del UID 10001 y con el formato que acepta la aplicación; `gen-secrets.sh` no sobrescribe; la aplicación los lee desde `/run/secrets/`; ningún secreto en `docker inspect` ni en el entorno de la aplicación o de PostgreSQL |
| `proxy.sh` | Readiness a través de Caddy; ningún puerto publicado; HTTP a HTTPS y HSTS; `/actuator/*` cerrado; la clave de staging (cabecera, cookie y `/__access`); que ni ella ni el token de la baja de un clic quedan en el registro; la IP de Caddy coincide con la que acepta la aplicación; con un `X-Forwarded-For` falso el límite de login sigue contando la IP real, y un cliente con otra IP real no queda limitado |
| `mail.sh` | Un registro en cada entorno entrega el email de verificación a un SMTP con STARTTLS obligatorio y autenticación |
| `egress.sh` (corre sola) | Los rangos de `egress-firewall.sh` son los de `IpRangeClassifier`. Sin las reglas, desde la aplicación de cada entorno responden la metadata (la real si el runner la tiene, y si no una simulada en `169.254.169.254`), el gateway de `edge` y el de `data` (con un servicio escuchando en el host) y una red privada (un `ip netns` con un par veth y una IP `10.x`); con ellas, ninguno, y tampoco otra red de Docker (a un contenedor suyo lo para Docker antes; al resto de esa red, una IP sin contenedor, lo descarta la regla de OpsWatch, y su contador sube). Siguen funcionando internet, DNS, PostgreSQL, el SMTP de prueba y la readiness a través de Caddy. `apply` dos veces deja las mismas reglas, y `check` falla si se rompe cada cosa que vigila. Repite todo tras `systemctl restart docker`, con la unidad instalada de verdad y las reglas quitadas antes: la unidad las pone otra vez antes de que arranque `dockerd`. Con la unidad rota (un parche en `/run` que hace fallar `ExecStart`), Docker no arranca ni reiniciándolo ni por `docker.socket`, no corre ningún contenedor, y al arreglarla vuelve todo con las reglas puestas. `check` falla con una regla ajena delante de `DOCKER-USER` en `FORWARD`, con una red sin su bridge y con Docker caído (con un `docker` de pega, sin tocar las redes de la pila). Los contenedores de la aplicación no tienen ninguna dirección IPv6, tampoco en `lo` |

Límites de la prueba: no comprueba que Let's Encrypt emita (usa la CA interna), ni que `smtp.resend.com` acepte el correo, ni el comportamiento con el DNS real del servidor. Eso es de la F4.

## Escaneo

- Trivy analiza la imagen en CI tras el build. La build falla con vulnerabilidades `CRITICAL` o `HIGH` que tengan corrección disponible ([CI/CD](ci-cd.md)).
- Dependabot vigila las imágenes base fijadas por digest.
