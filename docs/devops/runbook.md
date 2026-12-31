# Runbook de operación

Estado: escrito desde el código de la rama del servidor compartido (OW-063), **sin ejecutar en un servidor real** (OW-060) · Última revisión: 2026-12-28

> **Léelo antes de fiarte.** Todavía no hay servidor, y será uno compartido con otros servicios ([ADR-016](../adr/ADR-016-hosting.md)): lo primero es no tumbarlos. Ningún procedimiento de este documento se ha ejecutado en uno real: los scripts de `deploy/` se han probado en un runner de GitHub y en un laboratorio ([qué está probado](ci-cd.md#qué-está-probado)), pero el alta, las claves, R2, Healthchecks, los secretos de los environments de GitHub y `release.yml` de punta a punta no. Los pasos que dependen del servidor o de una cuenta externa llevan la marca **Pendiente (OW-060)**: se confirman la primera vez y este documento se corrige con lo que pase de verdad. Si un paso no sale como dice, para y apunta lo que viste.

Cada procedimiento dice cuándo se usa, los comandos en orden, qué salida esperar y qué hacer si no sale. El porqué de cada pieza está en [docker.md](docker.md#producción), [ci-cd.md](ci-cd.md#pipeline-de-despliegue-fase-6) y el [ADR-015](../adr/ADR-015-deployment.md); aquí solo lo imprescindible.

## Cómo se lee

- Los comandos son de **root** en el servidor (`sudo -i`), salvo los que dicen «en tu máquina». Ningún comando de este documento imprime un secreto ni lo lleva en su línea de comandos: los valores viajan por entrada estándar, por ficheros `0400` o por variables del propio shell. Si un día cambias un comando, mantén esa regla.
- Marcadores: `<servidor>` (el nombre DNS del servidor), `<dominio-prod>` y `<dominio-staging>` (los de `DEPLOY_DOMAIN` en `deploy/env/prod.env` y `deploy/env/staging.env`), `<propietario>` (el del repositorio de imágenes, `OPSWATCH_IMAGE_REPO` en `deploy/bin/deploy.sh`), `<admin>` (tu usuario con `sudo`), `<url del repositorio>`.
- `<entorno>` es `staging` o `prod`.
- Lo de los demás servicios del servidor no se nombra aquí: son «los demás servicios». Los comandos suponen `export PATH=/opt/opswatch/tools:$PATH` ([1.2](#12-preparar-la-sesión)) cuando usan `age`, `age-keygen` o `rclone`.
- **Con el visto bueno de Ricardo** marca los pasos que tocan lo de todos (recargar Caddy, aplicar el firewall): se hacen fuera del horario de uso de los demás servicios.

## Índice

1. [Antes de nada](#1-antes-de-nada)
2. [Alta del servidor](#2-alta-del-servidor)
3. [Despliegue](#3-despliegue)
4. [Rollback](#4-rollback)
5. [Copias y restauración](#5-copias-y-restauración)
6. [Rotación de secretos](#6-rotación-de-secretos)
7. [Incidentes](#7-incidentes)
8. [Mantenimiento](#8-mantenimiento)
9. [Lo que hoy no se puede hacer](#9-lo-que-hoy-no-se-puede-hacer)

---

## 1. Antes de nada

### 1.1 Dónde está cada cosa

| Ruta | Qué hay | Quién la crea |
|---|---|---|
| `/opt/opswatch/bin/` | Los scripts de `deploy/bin/` | `install.sh` |
| `/opt/opswatch/caddy/` | `opswatch.caddy`, la plantilla de los dos sitios | `install.sh` |
| `/opt/opswatch/tools/` | `age`, `age-keygen` y `rclone` | `install-tools.sh` |
| `/etc/caddy/opswatch.caddy` | Los dos sitios, con los dominios puestos. El `Caddyfile` del servidor solo lleva la línea `import opswatch.caddy` | `caddy-site.sh` |
| `/var/backups/opswatch/caddy/<fecha>/` | La copia de `/etc/caddy` de antes de cada cambio de `caddy-site.sh` (las diez últimas) | `caddy-site.sh` |
| `/opt/opswatch/<entorno>/` | `compose.yml` y `opswatch.env` | `install.sh` |
| `/opt/opswatch/<entorno>/image.env` | `OPSWATCH_IMAGE=<imagen>@<digest>` y, si se conoce, `OPSWATCH_VERSION`. Lo que corre | `deploy.sh` |
| `/opt/opswatch/<entorno>/previous.env` | La última versión buena anterior, para `rollback` | `deploy.sh` |
| `/opt/opswatch/<entorno>/deploying.env` | Solo existe mientras se cambia de versión. Si está y nadie despliega, el despliegue se cortó ([7.6](#76-despliegue-cortado-a-medias-deployingenv)) | `deploy.sh` |
| `/opt/opswatch/ssh/` | `sudoers` y `authorized_keys.example`: copias que no se activan solas | `install.sh` |
| `/opt/opswatch/systemd/` | Las unidades de systemd: firewall de salida, vigilante, copias, prueba de restauración y disco | `install.sh` |
| `/opt/opswatch/deploy.sha256` | El hash del `deploy/` instalado | `install.sh` |
| `/etc/opswatch/<entorno>/secrets/` | Un fichero por secreto, `0400` | `gen-secrets.sh` y a mano |
| `/etc/opswatch/caddy/staging-key` | La clave que abre staging, `0440` de root y del grupo `caddy` | `gen-secrets.sh staging` |
| `/etc/opswatch/<entorno>/stopped` | La marca de «parado a propósito». Si existe, ni el vigilante ni un despliegue levantan el entorno | `supervise.sh stop` |
| `/etc/opswatch/backup.env` | Remoto de las copias, claves públicas de age y URL de avisos, `0400` | A mano |
| `/etc/opswatch/backup.agekey` | La clave privada de age del servidor, `0400` | A mano (`age-keygen`) |
| `/var/backups/opswatch/<entorno>/{daily,weekly,predeploy}/` | Copias locales, ya cifradas | `backup.sh` |
| `/var/backups/opswatch/<entorno>/.deploy.lock` | El candado del despliegue y de la restauración | `deploy.sh` |
| `/var/log/opswatch/deploy-<entorno>-<fecha>.log` | El detalle de cada despliegue, `0600`, los 20 últimos por entorno | `deploy.sh` |
| `/etc/sudoers.d/opswatch-deploy` | Lo único que puede hacer como root el usuario de CI | Alta (2.9) |
| `/home/opswatch-deploy/.ssh/authorized_keys` | Las claves de CI, con comando forzado | Alta (2.9) |

Contenedores (`docker ps`): `opswatch-<entorno>-app-1` y `opswatch-<entorno>-postgres-1`; no hay contenedor de Caddy, la entrada es el Caddy del servidor. Volumen: `opswatch-<entorno>_postgres-data` (la base de datos). Los certificados y la cuenta ACME los guarda el Caddy del servidor: **no se tocan**. Registros: `journalctl -t opswatch-deploy` (cada petición de despliegue, también las rechazadas), `journalctl -t opswatch-supervise` (lo que hizo el vigilante), `journalctl -u 'opswatch-backup@prod'`, `journalctl -u opswatch-egress-firewall` y, del Caddy del servidor, `journalctl -u caddy`.

### 1.2 Preparar la sesión

Casi todo lo de abajo parte de esto. Pega el bloque tal cual, con `E` en el entorno que miras:

```bash
sudo -i
export PATH=/opt/opswatch/tools:$PATH         # age, age-keygen y rclone de OpsWatch
E=prod                                   # o staging
cd /opt/opswatch/$E
dc() { docker compose --env-file opswatch.env --env-file image.env "$@"; }
pg=$(docker ps -q --filter label=com.docker.compose.project=opswatch-$E --filter label=com.docker.compose.service=postgres --filter status=running)
app=$(docker ps -q --filter label=com.docker.compose.project=opswatch-$E --filter label=com.docker.compose.service=app --filter status=running)
```

`dc` es Compose con los dos ficheros de entorno. Sin `image.env`, Compose se niega a arrancar nada (la imagen se pide siempre por digest): si falta, mira [7.6](#76-despliegue-cortado-a-medias-deployingenv). `$pg` o `$app` vacíos quieren decir que ese contenedor no está en marcha.

### 1.3 Diagnóstico rápido

```bash
/opt/opswatch/bin/deploy.sh $E status          # no cambia nada, no toma el candado
docker ps -a --format 'table {{.Names}}\t{{.Status}}'
dc logs --since 30m --tail 200 app             # JSON (ECS), una línea por evento
/opt/opswatch/bin/egress-firewall.sh check
systemctl list-timers 'opswatch-*'
df -h / /var/backups; free -m
```

Qué esperar:

- `status` escribe una línea: `entorno=prod version=<versión> digest=sha256:<64 hex> salud=healthy anterior=<versión o ninguna>`. `salud` es `healthy`, `starting`, `unhealthy`, `running` (sin healthcheck), `detenido` o `ausente`. `version=desconocida` es normal si la imagen se puso a mano. Sale con 13 y «Docker no responde» si Docker está caído ([7.2](#72-el-firewall-de-salida-no-se-aplica)).
- `docker ps -a`: `opswatch-<entorno>-app-1` y `opswatch-<entorno>-postgres-1`, los dos `(healthy)`. La aplicación tarda hasta 90 s en estarlo tras arrancar. Si no están y el entorno no está parado a propósito, el vigilante los levanta en menos de un minuto.
- `egress-firewall.sh check` escribe `Firewall de salida correcto`. Si no, dice qué falta ([7.2](#72-el-firewall-de-salida-no-se-aplica)).
- `list-timers` muestra `opswatch-supervise@staging.timer`, `opswatch-supervise@prod.timer`, `opswatch-backup@prod.timer`, `opswatch-restore-check@prod.timer` y `opswatch-disk-check.timer`, con su próxima ejecución. `ls /etc/opswatch/$E/stopped` existe si alguien paró el entorno a propósito.
- `df`: por encima del 80 % salta el aviso de `disk-check.sh` ([7.3](#73-disco-lleno)).

Desde fuera, la única ruta de gestión pública es la readiness:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://<dominio-prod>/actuator/health/readiness     # 200
```

Un `/actuator/info`, `/actuator/prometheus` o `/actuator/health` desde fuera da `404` a propósito.

### 1.4 Qué versión corre

```bash
/opt/opswatch/bin/deploy.sh $E status | tr ' ' '\n' | grep -E '^(version|digest)='
docker exec "$app" wget -q -O - http://127.0.0.1:8081/actuator/info    # JSON con build.version
docker inspect --format '{{.Config.Image}}' "$app"                     # <imagen>@sha256:<digest>
```

La versión viene de `image.env` (la anota el despliegue) y la confirma `/actuator/info`, que solo se lee desde dentro del contenedor. Si difieren, manda la del contenedor. La v0.5.0 no publica `build.version`.

---

## 2. Alta del servidor

Se hace una vez, en este orden: lo que viene después necesita lo de antes. **Pendiente (OW-060)** entera: en el servidor no se ha hecho ningún paso.

El servidor es una VM ARM que **ya tiene Docker, Caddy y otros servicios** ([ADR-016](../adr/ADR-016-hosting.md)). Este alta no cambia nada de lo que ya corre: no instala, actualiza ni reinicia Docker ni Caddy, no reinicia el servidor, no escribe en `/usr/local/bin` ni cambia la configuración global de `sshd`. Dos pasos sí tocan lo de todos y llevan la marca **con el visto bueno de Ricardo, fuera del horario de uso de los demás servicios**: aplicar el firewall de salida (2.5) y recargar Caddy con los sitios de OpsWatch (2.7). Los demás servicios del servidor se miran antes y después de cada paso ([2.1](#21-requisitos-y-foto-previa)); si uno deja de responder, se deshace ese paso antes de seguir.

### 2.1 Requisitos y foto previa

- Linux con systemd, x86-64 o arm64: la imagen se publica para las dos ([CI/CD](ci-cd.md#imagen)). Las imágenes anteriores a OW-062, incluida la v0.5.0, son solo de amd64: en un servidor arm64 no se puede volver a ellas.
- Memoria y CPU libres para los topes de OpsWatch: producción, aplicación 1 GB y 1 CPU, PostgreSQL 512 MB y 0,5 CPU; staging, 768 MB y 0,5 CPU, y 256 MB y 0,25 CPU ([Docker](docker.md#lo-que-hace-deploycomposeyml)). Disco para dos bases de datos, las copias locales y unas pocas imágenes (481 MB en disco la de arm64).
- Docker Engine 25 o superior y Compose 2.20 o superior (`start_interval` en los healthchecks), y Caddy 2.8 o superior con su usuario y su grupo `caddy`, su unidad de systemd y un `Caddyfile` en `/etc/caddy`. `install.sh` los comprueba.
- Los puertos 22, 80 y 443 ya abiertos (son del servidor): no hay que abrir ninguno. Salida a internet libre (GitHub, el registro de imágenes, Let's Encrypt, el SMTP, R2, los avisos).
- Paquetes: `jq`, `curl`, `unzip`, `git`, `openssl`, `iptables` (con `iptables-restore`), `util-linux` (`flock` y `runuser`), `coreutils` y `sudo`. `install.sh` comprueba `jq`, `curl`, `unzip` e `iptables`; los demás, ver [2.3](#23-paquetes-que-faltan).
- Los dos nombres DNS (los `DEPLOY_DOMAIN` de `deploy/env/prod.env` y `deploy/env/staging.env`) apuntan al servidor con registros **sin proxy**: con un proxy delante, la aplicación vería su IP y no la del cliente, y los límites de velocidad contarían mal ([Caddy](docker.md#caddy-el-del-servidor)).

**La foto previa, antes de tocar nada.** Es lo que se compara después de cada paso. No va al repositorio.

```bash
install -d -m 0700 /root/foto-previa
cp -a /etc/caddy /root/foto-previa/caddy
iptables-save > /root/foto-previa/iptables.rules
docker ps -aq | xargs docker inspect -f '{{.Name}} {{.Config.Image}} {{.State.Status}} {{.State.StartedAt}} reinicios={{.RestartCount}}' \
  | sort > /root/foto-previa/contenedores.txt
docker network ls --format '{{.Name}}' | while read -r n; do
  printf '%s %s\n' "$n" "$(docker network inspect -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' "$n")"
done | sort > /root/foto-previa/redes-docker.txt
ip route > /root/foto-previa/rutas.txt
systemctl list-units --type=service --state=running --no-legend --plain | awk '{print $1}' \
  | grep -vE '^(fwupd|packagekit|udisks2|user@)' | sort > /root/foto-previa/servicios.txt
systemctl show caddy docker -p Id -p MainPID -p ActiveEnterTimestamp > /root/foto-previa/procesos.txt
for u in <la URL de cada servicio que sirve el Caddy del servidor>; do
  printf '%s %s\n' "$(curl -sS -o /dev/null -m 10 -w '%{http_code}' "$u")" "$u"
done > /root/foto-previa/sitios.txt
cat /root/foto-previa/sitios.txt
cat /root/foto-previa/redes-docker.txt /root/foto-previa/rutas.txt
```

**Las subredes.** OpsWatch crea cuatro redes de Docker con subredes fijas: `172.30.61.0/24` y `172.30.63.0/24` (producción, edge y data) y `172.30.62.0/24` y `172.30.64.0/24` (staging). Si alguna red de Docker o alguna ruta del servidor ya usa una subred que se solape con ellas (de `172.30.61.0/24` a `172.30.64.0/24`), **para y avisa a Ricardo**: no se cambia la red de nadie ni se levanta nada para ver qué pasa, porque dos redes solapadas cortan el tráfico de las dos. La salida es otra: cambiar las subredes de OpsWatch con un PR (las variables `DEPLOY_*_SUBNET`, `DEPLOY_EDGE_GATEWAY`, `DEPLOY_APP_IP` y `DEPLOY_EDGE_DYNAMIC_RANGE` de `deploy/env/*.env`, y las dos IP de `deploy/caddy/opswatch.caddy`), y volver a empezar por [2.4](#24-traer-deploy-y-arrancar-con-installsh).

Además, una copia del disco de arranque desde la consola del proveedor. Después de cada paso, se repiten los mismos comandos con otro nombre de fichero y se comparan con `diff`: los contenedores, los servicios y las respuestas tienen que ser los mismos (salvo lo de OpsWatch). Si un servicio cambió, se deshace ese paso. La foto guarda la hora de arranque y no el «Up 7 days» de `docker ps`, que cambia solo y ensucia el `diff`; deja fuera los servicios que van y vienen; y con el PID de Docker y de Caddy se ve si alguno se reinició. Si otro servicio se despliega entre dos pasos, repite la foto antes de seguir: la diferencia sería suya y no de OpsWatch.

### 2.2 Lo que ya tiene el servidor: se mira, no se cambia

OpsWatch no toca la configuración global de `sshd`: es de todos. Solo se mira.

```bash
sshd -T | grep -E '^(passwordauthentication|kbdinteractiveauthentication|permitrootlogin|allowusers) '
docker version --format '{{.Server.Version}}'      # 25 o más
docker compose version --short                    # 2.20 o más
caddy version                                      # 2.8 o más
getent group caddy
systemctl is-active docker caddy                   # active, active
```

- Si `AllowUsers` está definido, el usuario de CI de [2.9](#29-usuario-de-ci-sudoers-y-claves-ssh) (`opswatch-deploy`) tiene que estar en la lista. Añadirlo cambia la configuración de todos: lo decide Ricardo, y ningún script de OpsWatch lo hace.
- El usuario de CI no tiene contraseña (campo `*`) y entra solo con su clave: no depende de que las contraseñas estén permitidas o no.
- Si el servidor instala actualizaciones solas y una de ellas es de Docker, Docker se reinicia y con él caen los contenedores de OpsWatch hasta que el vigilante los levanta (hasta un minuto). Es lo esperado, no un fallo.
- No actives el backend nftables de Docker (`firewall-backend` en `daemon.json`): el firewall de salida es de iptables y `egress-firewall.sh check` falla con él ([Docker](docker.md#firewall-de-salida)). Si el servidor tiene `ufw` o `firewalld`, la unidad del firewall va detrás de ellos y solo se comprobó que no hay ciclos; **su orden real en el arranque está sin probar**: repite `egress-firewall.sh check` tras el primer reinicio.

### 2.3 Paquetes que faltan

Instala solo lo que falte, sin actualizar nada de lo que ya hay:

```bash
for c in jq curl unzip git openssl iptables iptables-restore flock runuser sudo; do command -v "$c" > /dev/null || echo "falta $c"; done
```

Con la lista (`apt-get` en Debian y Ubuntu; `iptables-restore` viene en el paquete `iptables`, `flock` y `runuser` en `util-linux`):

```bash
NEEDRESTART_SUSPEND=1 apt-get install -y --no-upgrade <los paquetes que faltan>
```

`--no-upgrade` evita que se actualice un paquete que ya está, y `NEEDRESTART_SUSPEND=1`, que Ubuntu ofrezca reiniciar servicios (Docker o Caddy) al terminar. Si aparece esa pregunta de todos modos, responde que no. Comprobado en el servidor (needrestart 3.5, Ubuntu 22.04): ni preguntó ni reinició nada.

### 2.4 Traer `deploy/` y arrancar con `install.sh`

```bash
git clone <url del repositorio> /root/opswatch-src
git -C /root/opswatch-src checkout --detach <tag o sha de main>
bash /root/opswatch-src/deploy/bin/deploy-hash.sh                    # 64 hex
bash /root/opswatch-src/deploy/bin/install.sh
```

Tiene que ser el commit que vas a desplegar: `deploy.sh` compara el hash instalado con el de `deploy/` en el commit del tag y se detiene si difieren ([3.4](#34-código-11-instalar-un-deploy-nuevo)). Esperado: una línea `Instalado …` por fichero y al final `Instalado deploy/ en /opt/opswatch (<hash>)` y «Siguiente:». Si falta algo (Caddy, su grupo, `jq`…), empieza con `Error: falta` y lista todo lo que falta. Es idempotente: repetirlo con los mismos ficheros dice `Sin cambios`. No activa ni arranca nada, y no reinicia nada.

```bash
bash /opt/opswatch/bin/install-tools.sh
```

Instala age 1.4.0 y rclone 1.76.1 en `/opt/opswatch/tools`, con la suma de cada descarga comprobada: si no coincide, no instala nada. Esperado: `Instalado age 1.4.0 en /opt/opswatch/tools` y `Instalado rclone 1.76.1 en /opt/opswatch/tools` (o `Sin cambios`). **Nunca instala en `/usr/local/bin`** ni en otro directorio de programas del sistema (se niega, también si se le pasa a mano): el `age` o el `rclone` de otro servicio no se pisa. Los scripts de OpsWatch ponen ese directorio primero en su `PATH`; en tu sesión, [1.2](#12-preparar-la-sesión) lo hace.

### 2.5 Firewall de salida, antes de levantar nada

Sin él, un contenedor arrancaría con acceso a la metadata de la nube y a la red privada. **Con el visto bueno de Ricardo, fuera del horario de uso de los demás servicios:** aplica reglas de `iptables`.

```bash
systemctl enable --now /opt/opswatch/systemd/opswatch-egress-firewall.service
/opt/opswatch/bin/egress-firewall.sh check
```

Esperado: `Firewall de salida correcto`. Las reglas son dos cadenas propias (`OPSWATCH-FORWARD` y `OPSWATCH-INPUT`) y un salto a cada una en la primera posición de `DOCKER-USER` y de `INPUT`; casan solo por los bridges de OpsWatch (`ow-<entorno>-edge` y `ow-<entorno>-data`), así que no cambian el tráfico de los demás servicios. Compara con la foto previa: los demás servicios responden igual. La unidad **no es requisito de Docker**: si falla, Docker y los demás servicios arrancan igual y lo que se queda parado es OpsWatch ([7.2](#72-el-firewall-de-salida-no-se-aplica)). Los controles de `deploy/test/checks/egress.sh` se repitieron en el servidor con los dos entornos en marcha (2026-12-29 y 2026-12-30): metadata, gateways, red privada, los demás servicios y el otro entorno no se alcanzan desde la aplicación; internet, DNS, PostgreSQL y el SMTP, sí. Para repetirlos sin quitar reglas ni reiniciar Docker, que es lo que hace el check en un runner: comprueba primero desde el servidor que el destino escucha, prueba después desde el contenedor (`docker exec <app> nc -w 2 <ip> <puerto>`) y mira que suba el contador de la regla (`iptables -nvxL OPSWATCH-FORWARD`, o `OPSWATCH-INPUT` para las direcciones del propio servidor). Un destino que no escucha no prueba nada. **Pendiente (OW-060):** que sobreviven a un reinicio de Docker y del servidor, cuando toque uno por otro motivo.

### 2.6 Secretos de cada entorno

```bash
/opt/opswatch/bin/gen-secrets.sh staging
/opt/opswatch/bin/gen-secrets.sh prod
```

Genera, sin sobrescribir nunca, los ficheros de `/etc/opswatch/<entorno>/secrets/` ([qué es cada uno](docker.md#secretos)) y, en staging, `/etc/opswatch/caddy/staging-key` (`0440`, de root y del grupo `caddy`: es con el que Caddy la lee; si el grupo no existe, el script se niega). Esperado: `Creada …` por fichero y, al final, `PENDIENTE: falta …/spring.mail.password` (sale por la salida de error). La clave de Resend se pone a mano, sin eco y sin dejarla en el historial:

```bash
for e in staging prod; do
  (umask 077; IFS= read -rsp "API key de Resend para $e (sin Intro al final): " k; echo
   printf '%s' "$k" > /etc/opswatch/$e/secrets/spring.mail.password; unset k)
done
/opt/opswatch/bin/gen-secrets.sh staging
/opt/opswatch/bin/gen-secrets.sh prod
```

Pega la clave y pulsa Intro (el Intro lo consume `read`, no se guarda). Puede ser la misma clave en los dos entornos; con una por entorno puedes revocar una sin tocar la otra. La segunda pasada de `gen-secrets.sh` le deja el dueño (UID 10001) y el modo `0400`; esperado: `Se conserva …` por fichero y ningún `PENDIENTE`. La aplicación no arranca sin esa clave, pero no la comprueba al arrancar: con una provisional (un texto cualquiera, con el mismo dueño y modo) se puede probar todo menos el correo antes de tener la cuenta del SMTP. Mientras esté puesta, los emails fallan y se reintentan. Al poner la de verdad hay que recrear la aplicación ([6.7](#67-clave-del-smtp-resend)).

La clave de staging es un valor que también necesita GitHub (`STAGING_KEY`). Para que no pase por la pantalla, **ponla con el procedimiento de [6.8](#68-clave-de-staging-staging-key)** en lugar de la que generó `gen-secrets.sh`, antes de [2.7](#27-primer-arranque-a-mano-y-los-sitios-en-caddy): `caddy-site.sh` no instala los sitios sin una clave válida que Caddy pueda leer.

Guarda ahora el paquete de secretos fuera del servidor: [5.8](#58-paquete-de-secretos). Sin la clave de cifrado, una copia se restaura pero sus datos cifrados no se leen.

### 2.7 Primer arranque a mano y los sitios en Caddy

El pipeline podría hacer el primer despliegue de staging (ya no hay un Caddy de OpsWatch que necesite las redes de los dos entornos), pero el de producción espera el smoke de staging y la primera vez conviene verlo a mano, con una imagen que ya pasó `ci`.

```bash
docker pull ghcr.io/<propietario>/opswatch:sha-<7 primeros del commit de main>
docker inspect --format '{{index .RepoDigests 0}}' ghcr.io/<propietario>/opswatch:sha-<7>
```

Esperado: `ghcr.io/<propietario>/opswatch@sha256:<64 hex>`. En un servidor arm64, Docker toma del índice la imagen de `linux/arm64`. Con ese valor, en cada entorno:

```bash
for e in staging prod; do
  echo "OPSWATCH_IMAGE=ghcr.io/<propietario>/opswatch@sha256:<digest>" > /opt/opswatch/$e/image.env
  (cd /opt/opswatch/$e && docker compose --env-file opswatch.env --env-file image.env up -d --wait)
  /opt/opswatch/bin/deploy.sh $e status
done
```

Esperado: cada `up` termina con aplicación y PostgreSQL `healthy` y `status` da `salud=healthy`. En el servidor, producción tarda unos 35 s y staging, con media CPU, de 64 a 71 s: cerca de los 90 s de `start_period`. `status` da `version=desconocida` hasta el primer despliegue con `deploy.sh`. Si no arranca, `dc logs app`: lo habitual es un secreto que falta o el SMTP mal puesto. Aún no hay sitio en Caddy, pero la aplicación ya responde desde el servidor: `curl -sS -o /dev/null -w '%{http_code}\n' http://172.30.61.2:8081/actuator/health/readiness` (200; la de staging, `172.30.62.2`).

**Los sitios en el Caddy del servidor.** Los dos nombres DNS tienen que apuntar ya al servidor: al recargar, Caddy pide los certificados a Let's Encrypt. Primero se valida, sin escribir nada en `/etc/caddy`:

```bash
/opt/opswatch/bin/caddy-site.sh check
```

Esperado: `La configuración entera de Caddy valida con los sitios de OpsWatch`. Si dice `Error: …` no cambió nada: el mensaje dice qué falta (la clave de staging, un dominio mal escrito, o una configuración del servidor que ya no valida sin OpsWatch: ese fallo no es nuestro y se arregla antes). Si Caddy del servidor depende de variables que solo existen en su unidad, `check` tampoco valida: se niega a tocar nada. Con el visto bueno de Ricardo, fuera del horario de uso:

```bash
/opt/opswatch/bin/caddy-site.sh install
```

Esperado: `Copia de lo anterior en /var/backups/opswatch/caddy/<fecha>`, `Instalado /etc/caddy/opswatch.caddy y su línea «import opswatch.caddy» en /etc/caddy/Caddyfile` y `Caddy recargado`. **Recarga, no reinicia.** Si la recarga falla, deja los ficheros como estaban, recarga otra vez y sale con 2. Compara con la foto previa: los demás sitios responden igual. Después, `journalctl -u caddy --since '5 minutes ago' --no-pager | tail -n 30` (la obtención de los certificados) y, desde fuera, `curl -sS -o /dev/null -w '%{http_code}\n' https://<dominio-prod>/actuator/health/readiness` (200). Staging sin la clave da 403 en todo menos en la readiness. Para quitar los sitios: `caddy-site.sh remove` (con la misma validación y la misma recarga).

**El vigilante.** Quien levanta los contenedores tras un reinicio o una caída. Las unidades son plantillas: se enlazan una vez y se activa el timer de cada entorno.

```bash
systemctl link /opt/opswatch/systemd/opswatch-supervise@.service /opt/opswatch/systemd/opswatch-supervise@.timer
systemctl enable --now opswatch-supervise@staging.timer opswatch-supervise@prod.timer
systemctl list-timers 'opswatch-supervise@*'
```

Esperado: los dos timers con su próxima ejecución. Con todo en marcha, no dice nada. `journalctl -t opswatch-supervise` solo muestra líneas cuando hizo algo ([Docker](docker.md#el-vigilante)).

La versión de este primer arranque es la de un commit de `main`, no la de un tag: en producción puede ser una `-SNAPSHOT`. `deploy.sh` la sustituye en el primer despliegue por tag. **Pendiente (OW-060):** todo este bloque.

### 2.8 Copias de seguridad

Después del primer arranque de producción (la base ya tiene tablas, [2.7](#27-primer-arranque-a-mano-y-los-sitios-en-caddy)) y **antes del primer tag**: cada despliegue de producción hace antes una copia, y sin copias configuradas da el código 12.

```bash
age-keygen -pq=false -o /etc/opswatch/backup.agekey && chmod 0400 /etc/opswatch/backup.agekey
age-keygen -y /etc/opswatch/backup.agekey          # imprime solo la clave pública (age1…)
```

La clave personal de la persona responsable se genera **en su máquina** con el mismo comando (`age-keygen -pq=false -o clave.key`); su privada va al gestor de contraseñas y nunca al servidor. `-pq=false` es obligatorio: las claves poscuánticas que genera age 1.4 por defecto no las abren las versiones antiguas de age ni se pueden mezclar con las clásicas.

```bash
install -m 0400 -o root -g root /root/opswatch-src/deploy/env/backup.env.example /etc/opswatch/backup.env
"${EDITOR:-vi}" /etc/opswatch/backup.env
stat -c '%a %U' /etc/opswatch/backup.env           # 400 root
```

En `backup.env` se escriben, entre comillas: las claves de R2 (`RCLONE_CONFIG_R2_ACCESS_KEY_ID`, `RCLONE_CONFIG_R2_SECRET_ACCESS_KEY` y el endpoint de la cuenta), las dos claves públicas en `BACKUP_AGE_RECIPIENTS` (la del servidor y la personal; menos de dos y los scripts se niegan) y las tres URL de Healthchecks (`HC_BACKUP_URL`, `HC_RESTORE_CHECK_URL` y `HC_DISK_URL`). El token de R2 solo debe alcanzar el bucket de las copias, con lectura y escritura de objetos. `backup.sh` avisa a `HC_BACKUP_URL` también cuando la copia es de staging: una copia manual de staging marca como buena la comprobación de producción.

Una copia a mano y su prueba, antes de activar los timers:

```bash
/opt/opswatch/bin/backup.sh prod daily
/opt/opswatch/bin/restore-check.sh prod
```

Esperado: `backup.sh` termina con `Copia daily de prod terminada: <AAAAMMDDTHHMMSSZ>` y `restore-check.sh` con `Copia daily/<…> restaurada y verificada: Flyway <versión>, <n> tablas`. Si falla, el mensaje dice por qué (`Error: …`): remoto mal escrito, token sin permisos, la clave del servidor fuera de los destinatarios. Con los dos en verde:

```bash
systemctl link /opt/opswatch/systemd/opswatch-backup@.service /opt/opswatch/systemd/opswatch-backup@.timer \
  /opt/opswatch/systemd/opswatch-restore-check@.service /opt/opswatch/systemd/opswatch-restore-check@.timer \
  /opt/opswatch/systemd/opswatch-disk-check.service /opt/opswatch/systemd/opswatch-disk-check.timer
systemctl enable --now opswatch-backup@prod.timer opswatch-restore-check@prod.timer opswatch-disk-check.timer
systemctl list-timers 'opswatch-*'
```

Solo `prod` tiene timers (copia diaria a las 03:15 UTC y prueba de restauración los domingos a las 05:00 UTC); staging no tiene copias programadas. En Healthchecks.io, tres comprobaciones: la copia diaria (periodo de 1 día), la prueba de restauración (7 días) y el disco (1 hora). **Pendiente (OW-060):** R2, Healthchecks y el servidor real.

### 2.9 Usuario de CI, `sudoers` y claves SSH

El pipeline entra con `opswatch-deploy`, que solo puede ejecutar `gate.sh` ([cómo funciona](ci-cd.md#por-ssh-con-un-comando-forzado)). Una clave por entorno: la de staging no sirve para producción.

En tu máquina (Linux, macOS o Git Bash), con `gh` autenticado:

```bash
umask 077
for e in staging production; do
  ssh-keygen -q -t ed25519 -N '' -C "opswatch-ci-${e/production/prod}" -f "./opswatch-ci-$e"
  gh secret set DEPLOY_SSH_KEY --env "$e" < "./opswatch-ci-$e"
done
```

El secreto `DEPLOY_SSH_KEY` de cada environment queda puesto sin mostrarse (los environments ya existen: [2.10](#210-github-environments-secretos-y-variables)). Las públicas (`opswatch-ci-staging.pub` y `opswatch-ci-production.pub`) van al servidor. En el servidor:

```bash
useradd --create-home --shell /bin/bash --password '*' opswatch-deploy
visudo -cf /opt/opswatch/ssh/sudoers
install -m 0440 -o root -g root /opt/opswatch/ssh/sudoers /etc/sudoers.d/opswatch-deploy
visudo -c
install -d -m 0700 -o opswatch-deploy -g opswatch-deploy /home/opswatch-deploy/.ssh
install -m 0600 -o opswatch-deploy -g opswatch-deploy /opt/opswatch/ssh/authorized_keys.example /home/opswatch-deploy/.ssh/authorized_keys
"${EDITOR:-vi}" /home/opswatch-deploy/.ssh/authorized_keys
chown opswatch-deploy:opswatch-deploy /home/opswatch-deploy/.ssh/authorized_keys; chmod 0600 /home/opswatch-deploy/.ssh/authorized_keys
```

`visudo -cf` va **antes** de instalar el `sudoers`: un fichero roto en `/etc/sudoers.d/` puede dejarte sin `sudo`. En `authorized_keys`, cambia `<CLAVE-PUBLICA-DE-STAGING>` y `<CLAVE-PUBLICA-DE-PROD>` por la parte larga (la segunda palabra) de cada `.pub`. Deja intacto `restrict,command="…"` de cada línea. El usuario no tiene contraseña (campo `*`) y necesita una shell válida, porque SSH ejecuta con ella el comando forzado. El `sudo` de Ubuntu 26.04 es `sudo-rs`; el `sudoers` de `deploy/ssh/` vale con los dos. El `sudoers` y las claves de `/opt/opswatch/ssh/` son copias: `install.sh` no actualiza lo que ya está en `/etc/sudoers.d/` ni en `authorized_keys` ([3.4](#34-código-11-instalar-un-deploy-nuevo)).

Comprueba desde tu máquina, con la clave de staging, antes de borrarla:

```bash
ssh -i ./opswatch-ci-staging -o IdentitiesOnly=yes opswatch-deploy@<servidor> status
ssh -i ./opswatch-ci-staging -o IdentitiesOnly=yes opswatch-deploy@<servidor> id
```

Esperado: la primera da `entorno=staging version=… digest=… salud=healthy anterior=ninguna`; la segunda, `Petición no válida: solo se admite deploy <versión> <digest> <hash>, rollback o status` y sale con 10. Una sesión con shell, un túnel, `scp` o `sftp` tiene que fallar igual (`scp` lo dice como `Received message too long`: es el mensaje de la puerta, leído como si fuera su protocolo). Repite con la de producción (`entorno=prod`). Después, borra las privadas de tu máquina: `rm ./opswatch-ci-staging ./opswatch-ci-production`. La privada vive solo en GitHub. Hecho en el servidor el 2026-12-29, con las dos claves; `checks/gate.sh` prueba lo mismo en un runner.

### 2.10 GitHub: environments, secretos y variables

Los dos environments y el ruleset existen desde el 2026-12-28. Si alguna vez faltan, se vuelven a crear **antes** de empujar un tag: un job que nombra un environment que no existe lo crea GitHub solo, sin aprobación ni restricción de ramas y sin sus secretos ([ci-cd.md](ci-cd.md#secretos-y-variables)). Están en Settings → Environments, así:

| Environment | Ramas y tags permitidos | Revisores |
|---|---|---|
| `staging` | `main` y los tags `v*` | Ninguno |
| `production` | Solo los tags `v*` | La persona responsable, obligatorio |

Más un ruleset de tags (Settings → Rules) sobre `v*` que impide actualizarlos y borrarlos, sin excepciones. Para comprobarlo: `gh api repos/<propietario>/opswatch/environments` y `gh api repos/<propietario>/opswatch/rulesets`. Faltan los secretos y las variables de cada environment:

| | Secretos | Variables |
|---|---|---|
| `staging` | `DEPLOY_SSH_KEY`, `SMOKE_EMAIL`, `SMOKE_PASSWORD`, `STAGING_KEY` | `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS`, `SMOKE_URL` |
| `production` | `DEPLOY_SSH_KEY`, `SMOKE_EMAIL`, `SMOKE_PASSWORD` | `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS`, `SMOKE_URL` |

- `DEPLOY_HOST` es el **nombre DNS** de `<servidor>`, no una IP: las variables salen en los registros públicos de Actions.
- `DEPLOY_KNOWN_HOSTS` es la clave pública del servidor, en formato `known_hosts`. En tu máquina: `gh variable set DEPLOY_KNOWN_HOSTS --env staging --body "<servidor> $(ssh <admin>@<servidor> cat /etc/ssh/ssh_host_ed25519_key.pub | cut -d' ' -f1,2)"` (y `production`). Sale de una sesión SSH que ya está autenticada; un `ssh-keyscan` por red no autentica al servidor. El `cut` quita el comentario de la clave, que lleva el nombre de la máquina.
- `SMOKE_URL` es `https://<dominio-…>`, sin ruta ni barra final.
- `SMOKE_EMAIL` y `SMOKE_PASSWORD` son de una cuenta de pruebas con una organización, en cada entorno: se registra por la interfaz con un email que controlas, se verifica con el enlace que llega, se crea la organización y se guardan los valores con `gh secret set SMOKE_PASSWORD --env <environment>` (pide el valor sin mostrarlo). El smoke solo lee.
- `STAGING_KEY`: lo pone [6.8](#68-clave-de-staging-staging-key). `DEPLOY_SSH_KEY`: 2.9.

**Pendiente (OW-060):** `SMOKE_EMAIL` y `SMOKE_PASSWORD`, y ver las restricciones en marcha en el primer despliegue.

### 2.11 Monitores externos y comprobación final

- Un monitor externo de `https://<dominio-prod>/actuator/health/readiness` (200 = vivo). La readiness incluye PostgreSQL. Es lo único que avisa si el servidor entero está caído.
- Avisos de Healthchecks.io de la copia, la restauración y el disco (2.8).
- Los demás servicios del servidor responden igual que en la foto previa ([2.1](#21-requisitos-y-foto-previa)).
- **Pendiente (OW-060), criterios de aceptación de la issue:** los controles de `egress.sh` repetidos en el servidor, una copia de R2 restaurada en otra máquina ([5.5](#55-en-otra-máquina-desde-r2)), el rollback probado en staging ([4.2](#42-a-mano)), calificación A en un test público de TLS y un email de verificación a Gmail con SPF, DKIM y DMARC en `pass`. Antes del primer tag, un `workflow_dispatch` a staging ([3.1](#31-a-staging-por-workflow_dispatch)): `release.yml` no se ha ejecutado nunca de punta a punta.

---

## 3. Despliegue

El pipeline despliega **el digest que ya pasó `ci`**, nunca reconstruye. Cómo funciona: [ci-cd.md](ci-cd.md#pipeline-de-despliegue-fase-6).

### 3.1 A staging por `workflow_dispatch`

**Cuándo:** probar un commit de `main` antes de etiquetarlo, o ensayar el pipeline. Nunca llega a producción.

1. El commit tiene que estar en `main` y su `ci` en verde (si sigue en curso, falla y dice que lo relances al terminar).
2. Si `deploy/` cambió desde la última instalación, el despliegue dará 11. Compruébalo antes: en un clon, en ese commit, `bash deploy/bin/deploy-hash.sh` y en el servidor `cat /opt/opswatch/deploy.sha256`. Si difieren, [3.4](#34-código-11-instalar-un-deploy-nuevo).
3. En tu máquina:

```bash
gh workflow run release.yml --ref main -f sha=<de 7 a 40 hex>
gh run watch
```

Esperado: `resolve` en verde y `staging` en verde (despliegue y smoke). En el servidor, `deploy.sh staging status` da la versión nueva (`X.Y.Z-SNAPSHOT` mientras no se publique) y `salud=healthy`. Si el smoke falla, staging **se queda como está** para mirarlo: no hay rollback automático en staging.

### 3.2 A producción por tag

**Cuándo:** una release. La checklist completa (milestone, `pom.xml` en `X.Y.Z`, environments, notas) está en [versioning.md](../development/versioning.md#proceso-de-release); aquí lo que toca al servidor.

Antes: el commit del tag está en `main`, su `pom.xml` lleva exactamente `X.Y.Z`, `ci` pasó entero, el hash de `deploy/` coincide con el instalado (3.1, paso 2), las copias funcionan (`restore-check.sh prod` en verde) y `df -h` está por debajo del 80 %.

```bash
git tag vX.Y.Z <sha de main>
git push origin vX.Y.Z
gh run watch
```

El tag se empuja **una vez** y no se mueve ni se borra (el ruleset lo impide). Orden de `release.yml`: `resolve`, `promote` (tags de imagen `X.Y.Z` y `X.Y` sobre el mismo digest, SBOM y release en borrador), `staging` (despliegue y smoke), una **aprobación en GitHub** del environment `production` y `production` (copia previa, despliegue y smoke). Si el smoke de producción falla, el job vuelve solo a la versión anterior y queda en rojo ([4.1](#41-automático)). La release en borrador la revisa y publica una persona.

Esperado: los cuatro jobs en verde. En el servidor, `deploy.sh prod status` da `version=X.Y.Z` y `anterior=<la versión de antes>`. Hay unos segundos de corte mientras arranca la versión nueva: con una sola instancia es lo esperado.

Si algo falla, el código de salida de `deploy.sh` está en la tabla de abajo y el detalle en el servidor: `ls -t /var/log/opswatch/deploy-prod-*.log | head -1 | xargs tail -n 80`.

### 3.3 Códigos de salida

Los imprime el job como `::error::` (ver [`deploy-ssh.sh`](../../.github/scripts/deploy-ssh.sh)). La salida por SSH es pública, así que no lleva detalle: el detalle está en el servidor.

| Código | Qué pasó | El servidor | Qué hacer |
|---|---|---|---|
| 0 | Hecho | Versión nueva | Nada |
| 10 | Petición no válida: versión, digest o hash mal formados, o `-SNAPSHOT` en producción | Sin cambios | Producción no admite una `-SNAPSHOT`. Si el workflow manda otra cosa que `X.Y.Z`, un digest `sha256:<64 hex>` y un hash de 64 hex, es un error del workflow: abre una issue |
| 11 | El `deploy/` instalado no es el del tag | Sin cambios | [3.4](#34-código-11-instalar-un-deploy-nuevo), y relanza el job |
| 12 | Falló la copia previa (solo producción) | Sin cambios | Lee el final del log. Lanza `backup.sh prod predeploy` a mano para ver el error en pantalla ([5.2](#52-lanzar-una-copia)): suele ser R2 (token o red), la clave de age, o PostgreSQL parado. Arréglalo y relanza |
| 13 | Falló otra comprobación previa, o el entorno está parado a propósito | Sin cambios | Lee el log: **el entorno parado a propósito** (`ls /etc/opswatch/<entorno>/stopped`; se levanta con `supervise.sh start <entorno>`, [7.8](#78-queja-por-abuso)), firewall (`egress-firewall.sh check`, [7.2](#72-el-firewall-de-salida-no-se-aplica)), imagen que no baja (`docker pull` a mano), candado ocupado (otro despliegue o una restauración; espera hasta 15 min), Docker que no responde, `jq` que falta, o un `rollback` sin versión anterior |
| 20 | La versión nueva no quedó lista (o no es la pedida) y ya se volvió a la anterior | La de antes, en marcha | Lee el log (lleva las últimas 80 líneas de la aplicación). El tag no se puede mover: la corrección va en una versión nueva |
| 21 | No quedó lista y no hay a qué volver, o la anterior no volvió | **Puede estar caído** | Hace falta una persona: [4.2](#42-a-mano) y [7.1](#71-la-web-no-responde). Sin versión anterior, `image.env` se quita |
| 255 | No se pudo ni conectar por SSH (lo dice `ssh`, no `deploy.sh`) | No se sabe | `DEPLOY_HOST`, que el puerto 22 esté abierto, la clave (`DEPLOY_SSH_KEY`) y la huella (`DEPLOY_KNOWN_HOSTS`, que cambia si se rehizo el servidor) |

Otros fallos no son de `deploy.sh`: `resolve` rojo (el commit no está en `main`, el `pom.xml` no lleva la versión del tag, `ci` no pasó o la imagen no existe; el mensaje dice qué hacer) y un smoke rojo (staging se queda como está; producción vuelve atrás).

### 3.4 Código 11: instalar un `deploy/` nuevo

**Cuándo:** el job dio 11, o sabes que `deploy/` cambió. Cualquier cambio en `deploy/` lo provoca, también un comentario, un cambio de `ssh/` o un PR de Dependabot que sube una imagen de `compose.yml`. Quien lo da por bueno es una persona: el pipeline no puede cambiar el servidor.

```bash
git -C /root/opswatch-src fetch --tags origin
git -C /root/opswatch-src checkout --detach <tag o sha del despliegue>
bash /root/opswatch-src/deploy/bin/deploy-hash.sh        # empieza como el «pedido» del mensaje de 11
bash /root/opswatch-src/deploy/bin/install.sh
cat /opt/opswatch/deploy.sha256                          # el mismo hash
```

Después relanza el job fallido (Re-run failed jobs, con el mismo commit). `install.sh` copia, no aplica. Lo que cambió pide, además:

- **`ssh/sudoers` o `ssh/authorized_keys.example`:** repite lo de [2.9](#29-usuario-de-ci-sudoers-y-claves-ssh) (`visudo -cf`, `install` y revisar `authorized_keys`).
- **`systemd/`:** `install.sh` ya hizo `daemon-reload`. Si cambió la del firewall, aplica con `egress-firewall.sh apply` (con el visto bueno de Ricardo: son reglas de `iptables`). Si cambió la del vigilante, el timer la usa en la siguiente ejecución.
- **`caddy/opswatch.caddy`:** `/opt/opswatch/bin/caddy-site.sh check` y, con el visto bueno de Ricardo, `caddy-site.sh install`: valida la configuración entera, guarda la anterior y **recarga** Caddy (no lo reinicia). **Pendiente (OW-060).**
- **`compose.yml` o `env/<entorno>.env`** (topes, redes, IP): se aplican en el siguiente despliegue que cambie la versión. Para aplicarlos ya, con la misma versión: `dc up -d --wait` en ese entorno (`deploy.sh` con el mismo digest sano no toca nada). **Pendiente (OW-060).**

---

## 4. Rollback

El rollback es **redesplegar el digest anterior, sin tocar la base de datos**. Las migraciones siguen las reglas de [expand / contract](../database/migrations.md#cambios-compatibles-hacia-atrás-expand--contract): la versión anterior funciona con el esquema nuevo.

### 4.1 Automático

Dos casos, los dos de `deploy.sh`/`release.yml`, sin que nadie haga nada:

- **La versión nueva no queda lista** (`up --wait` falla, o el digest, la readiness o la versión no son los esperados): `deploy.sh` restaura el `image.env` de antes, vuelve a levantar y sale con 20 (o con 21 si tampoco vuelve la anterior). Vale en los dos entornos.
- **El despliegue de producción salió bien pero el smoke falla:** el job `production` ejecuta `rollback` por SSH y queda en rojo igualmente.

Esperado tras el primer caso: `deploy.sh <entorno> status` con la versión de antes y `salud=healthy`. Si no, [4.2](#42-a-mano).

### 4.2 A mano

**Cuándo:** una versión buena para el pipeline que falla en uso real, o un 21.

```bash
/opt/opswatch/bin/deploy.sh $E status          # anterior=<versión> (si dice «ninguna», no hay a qué volver)
/opt/opswatch/bin/deploy.sh $E rollback
```

Esperado: `Vuelta a <versión> en prod` y salida 0. `rollback` no hace copia ni mira el hash, pero sí el firewall; comprueba readiness y digest (la versión solo si la imagen la publica: la v0.5.0 no) y, al terminar bien, **borra `previous.env`**: un segundo `rollback` sale con 13 («no hay una versión anterior») en vez de volver a la versión mala. Si el rollback falla, vuelve a la que había (20) o dice que ninguna quedó lista (21).

En este servidor (arm64) solo se puede volver a una imagen publicada desde OW-062: las anteriores, incluida la v0.5.0, son solo de amd64 y no arrancan. Después, `image.env` apunta a la versión vieja. Si es anterior a OW-061, el registro vuelve a estar abierto aunque lo hubieras cerrado, y no se pausan más monitores de cuentas deshabilitadas ([7.4](#74-emails-que-no-llegan), punto 3). Para volver a avanzar hace falta un tag nuevo con la corrección; relanzar el tag malo no sirve.

**Sin versión anterior y el entorno caído (21):** hay que arrancar un digest conocido: el de un tag publicado (`docker pull ghcr.io/<propietario>/opswatch:X.Y.Z` y `docker inspect --format '{{index .RepoDigests 0}}' ghcr.io/<propietario>/opswatch:X.Y.Z`) o uno que ya esté en el servidor (`docker image ls --digests`).

```bash
echo "OPSWATCH_IMAGE=ghcr.io/<propietario>/opswatch@sha256:<digest conocido>" > /opt/opswatch/$E/image.env
dc up -d --wait
/opt/opswatch/bin/deploy.sh $E status
```

**Si la migración nueva rompió la versión anterior** (no debería, por expand / contract): el rollback de aplicación no basta. Restaura la copia `predeploy` de justo antes de ese despliegue ([5.4](#54-en-el-mismo-servidor)) y pierdes lo escrito desde entonces. Es el único caso en que el rollback toca datos.

**Pendiente (OW-060):** probar el rollback en staging (es un criterio de aceptación).

---

## 5. Copias y restauración

Qué hace cada script: [docker.md](docker.md#copias-de-seguridad). Resumen: `pg_dump` cifrado con age, subido a R2 y comprobado; 7 diarias, 4 semanales y 5 `predeploy`, cada una con su manifiesto. El RPO es de 24 h. Los timers solo existen para producción.

### 5.1 Qué copia y qué no

- Copia la base de datos. **No** copia los secretos: sin `opswatch.security.encryption.keys.0` las copias se restauran, pero los headers de los monitores y la configuración de los canales no se pueden descifrar ([5.8](#58-paquete-de-secretos)).
- La copia diaria sale a las 03:15 UTC (`Persistent`: si el servidor estaba apagado, sale al arrancar); la de `predeploy`, antes de cada despliegue de producción.

### 5.2 Lanzar una copia

```bash
/opt/opswatch/bin/backup.sh prod daily          # o predeploy, o staging
```

Esperado: líneas `[backup] …` y al final `Copia daily de prod terminada: <AAAAMMDDTHHMMSSZ>`. Sale con 1 y `Error: …` si algo falla (no deja ficheros a medias). Espera hasta 15 minutos si hay otra copia o un despliegue en curso. No hace falta parar nada.

### 5.3 Comprobar que funcionan

```bash
systemctl list-timers 'opswatch-backup@*' 'opswatch-restore-check@*'
journalctl -u 'opswatch-backup@prod' -n 30 --no-pager
ls -lt /var/backups/opswatch/prod/daily | head -5
/opt/opswatch/bin/restore-check.sh prod
bash -c 'set -a; . /etc/opswatch/backup.env; set +a; RCLONE_CONFIG=/dev/null rclone lsf "${BACKUP_REMOTE}/prod/daily"'
```

- La última copia diaria tiene menos de 24 h y cada una tiene sus dos ficheros, `.dump.age` y `.json.age` (sin manifiesto, la copia no está completa y nadie la usa).
- `restore-check.sh` baja la última diaria y la restaura en un PostgreSQL desechable, sin red: termina con `Copia daily/<…> restaurada y verificada`. Falla si no hay copia, si tiene más de 48 h, si está cortada o alterada o si los recuentos no coinciden. Corre solo los domingos y avisa a Healthchecks.
- Los avisos de Healthchecks son lo que te dice que algo dejó de pasar: si no llega el de la copia, no hay copia.

### 5.4 En el mismo servidor

**Cuándo:** datos corruptos o borrados, o la base de datos perdida. Sustituye la base del entorno por la copia.

```bash
/opt/opswatch/bin/restore.sh prod latest            # o <AAAAMMDDTHHMMSSZ>, daily/<…>, weekly/<…>, predeploy/<…>
```

`latest` es la más reciente, diaria o `predeploy`. El script descarga y comprueba el SHA-256, **te enseña qué va a restaurar** (entorno de origen, fecha, versión de Flyway, filas) y pide escribir `restaurar prod`. Después restaura en una base nueva, compara con el manifiesto, y solo entonces para la aplicación unos segundos, renombra la base actual a `opswatch_antes_<fecha>` y la restaurada a `opswatch`, y arranca la aplicación. Esperado: `La base restaurada coincide con el manifiesto`, `La aplicación está lista` y un resumen con la base anterior. Si falla antes del cambio, la base actual y la aplicación siguen como estaban. Espera hasta 15 minutos a un despliegue o una copia en curso.

Tras restaurar: `deploy.sh prod status` en `healthy` y entra a la interfaz.

### 5.5 En otra máquina, desde R2

**Cuándo:** el servidor se perdió. Lleva tiempo: tenlo claro de antemano. Necesitas: el paquete de secretos ([5.8](#58-paquete-de-secretos)), la clave privada de age personal, las credenciales de R2 y acceso al DNS.

1. Alta de la máquina: [2.1](#21-requisitos-y-foto-previa) a [2.5](#25-firewall-de-salida-antes-de-levantar-nada) (Docker, Caddy, paquetes, `install.sh`, `install-tools.sh` y el firewall).
2. Los secretos del paquete, **antes** de `gen-secrets.sh` (que nunca sobrescribe lo que existe). En la máquina nueva, con la clave personal en un fichero temporal sin eco:

```bash
(umask 077; IFS= read -rsp "Clave privada de age (AGE-SECRET-KEY-1…): " k; echo; printf '%s\n' "$k" > /root/age.key; unset k)
install -d -m 0700 /etc/opswatch/prod/secrets
age -d -i /root/age.key /root/secretos-prod-<fecha>.age | tar -x -C /etc/opswatch/prod/secrets
/opt/opswatch/bin/gen-secrets.sh prod
```

El paquete se copia antes a la máquina (`scp`). `gen-secrets.sh` genera lo que falta (la contraseña de PostgreSQL, que es nueva, porque la base nueva también) y deja dueño y modo. Pon también la clave del SMTP (2.6).

3. `/etc/opswatch/backup.env` y `/etc/opswatch/backup.agekey` como en [2.8](#28-copias-de-seguridad): la clave del servidor es **nueva** (la anterior se perdió con él), y en `BACKUP_AGE_RECIPIENTS` van su pública y la personal. Las copias que ya existen solo las abre la personal.
4. PostgreSQL en marcha, **sin la aplicación**. Compose necesita un `image.env` aunque solo arranques la base: usa el digest de una versión publicada (el manifiesto de la copia dice cuál corría: `age -d -i /root/age.key <copia>.json.age`, campo `app_digest`).

```bash
echo "OPSWATCH_IMAGE=ghcr.io/<propietario>/opswatch@sha256:<digest>" > /opt/opswatch/prod/image.env
cd /opt/opswatch/prod && docker compose --env-file opswatch.env --env-file image.env up -d --wait postgres
/opt/opswatch/bin/restore.sh prod latest --key /root/age.key
```

Con una base vacía no hay aplicación que detener: restaura y cambia la base. Esperado: igual que en 5.4. La confirmación sigue siendo `restaurar prod`.

5. La aplicación, los sitios en Caddy y el vigilante (2.7), `rm -f /root/age.key`, y el DNS apuntando a la máquina nueva. Si el servidor es otro, actualiza `DEPLOY_HOST` y `DEPLOY_KNOWN_HOSTS` en los environments de GitHub, y las claves SSH de CI (2.9) si no las reutilizas.
6. Una copia nueva con `backup.sh prod daily` y los timers (2.8).

**Pendiente (OW-060):** esta restauración, de punta a punta, contra R2 y en una máquina distinta, es un criterio de aceptación y no se ha hecho. Si falla algún paso, anótalo aquí.

Sin los scripts, solo con `age` y `pg_restore`, está en [docker.md](docker.md#restaurar).

### 5.6 Qué hacer con `opswatch_antes_<fecha>`

`restore.sh` **no borra nunca** la base anterior: queda en el mismo PostgreSQL como `opswatch_antes_<fecha>` y ocupa disco.

```bash
docker exec "$pg" psql -X -U opswatch -d postgres -c "SELECT datname, pg_size_pretty(pg_database_size(datname)) FROM pg_database ORDER BY 1"
```

- **Guárdala** mientras no estés seguro de que la restaurada está bien (tras la restauración y al menos hasta la siguiente copia diaria buena).
- **Bórrala** cuando ya no haga falta; el script imprime el comando exacto al terminar:

```bash
docker exec "$pg" psql -X -U opswatch -d postgres -c 'DROP DATABASE "opswatch_antes_<fecha>"'
```

- **Deshacer la restauración** (la restaurada resultó peor): con la aplicación parada, se renombran al revés.

```bash
docker stop "$app"
docker exec "$pg" psql -X -U opswatch -d postgres -v ON_ERROR_STOP=1 -c "ALTER DATABASE opswatch RENAME TO opswatch_descartada; ALTER DATABASE \"opswatch_antes_<fecha>\" RENAME TO opswatch;"
docker start "$app"
```

Si el `RENAME` dice que la base está en uso, queda alguna conexión: `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'opswatch' AND pid <> pg_backend_pid()`. Una restauración puede haber dejado también `opswatch_restaurada_<fecha>` si falló: es suya y el propio script la intenta borrar; si aparece, bórrala igual.

### 5.7 Qué falla y qué dice

| Mensaje de los scripts | Causa habitual |
|---|---|
| `falta /etc/opswatch/backup.env` o `debe ser de root y 0400` | El fichero no existe o tiene otro dueño o modo |
| `BACKUP_AGE_RECIPIENTS necesita al menos dos claves distintas` | Falta la clave del servidor o la personal |
| `la clave de … no está entre los destinatarios` | `backup.agekey` no corresponde a ninguna clave de `BACKUP_AGE_RECIPIENTS` |
| `no se pudo subir …` o `lo subido … no coincide` | R2: credenciales, endpoint o red |
| `el manifiesto … no se abre con la clave` | La copia se cifró para otras claves ([6.11](#611-claves-de-age)) |
| `no coincide con su manifiesto: la copia está cortada o alterada` | Descarga cortada o copia modificada: prueba con otra copia |
| `la última copia diaria es … y tiene N h` | No hay copia nueva en 48 h: mira el timer y el aviso de Healthchecks |

### 5.8 Paquete de secretos

Es lo que permite leer los datos cifrados de una copia en otra máquina: la clave de cifrado, la de huella y la JWT. No hay un script: son tres ficheros cifrados con la clave pública de age **personal** (la que no está en el servidor) y guardados fuera. Se hace tras generar los secretos y de nuevo tras cualquier cambio de ellos.

```bash
tar -C /etc/opswatch/prod/secrets -cf - opswatch.security.jwt.private-key opswatch.security.encryption.keys.0 opswatch.security.fingerprint.key \
  | age -r <clave pública de age personal> -o /root/secretos-prod-$(date -u +%Y%m%d).age
```

Cópialo a tu máquina (`scp <admin>@<servidor>:...`; el fichero ya está cifrado), bórralo del servidor y guárdalo en el gestor de contraseñas junto a la clave privada que lo abre. Comprueba que abre, en tu máquina: `age -d -i clave.key secretos-prod-<fecha>.age | tar -tf -` debe listar los tres nombres. El paquete de staging no hace falta: staging no tiene copias. **Pendiente (OW-060).**

---

## 6. Rotación de secretos

### 6.1 Reglas

- **Staging primero**, en cada rotación posible: ensáyala allí.
- **Antes de tocar producción:** una copia fresca (`backup.sh prod daily`), ningún despliegue en curso (`flock -n /var/backups/opswatch/prod/.deploy.lock true && echo libre`), y una ventana en la que unos segundos de corte no importen.
- Un secreto se cambia con el procedimiento de su sección: **escribir a un fichero nuevo y `mv`**, nunca editar el que está montado en un contenedor.
- `deploy.sh` con el mismo digest sano no reinicia nada, así que para que la aplicación lea un secreto nuevo se recrea con Compose (`up -d --force-recreate`).
- Los secretos se escriben sin eco y sin dejarlos en el historial. En los comandos de abajo, el valor nuevo vive solo en una variable del shell (`unset` después) o en un fichero `0400`.

### 6.2 Resumen

| Secreto | ¿Rota hoy? | Qué invalida | Sección |
|---|---|---|---|
| Clave JWT (`opswatch.security.jwt.private-key`) | **Sí**, sin la ventana de transición | Los access tokens en curso (15 min) | [6.3](#63-clave-jwt) |
| Clave de cifrado (`…encryption.keys.0`) | **No** sin cambiar `deploy/compose.yml` y el código | — (cambiarla a mano rompe lo cifrado) | [6.4](#64-clave-de-cifrado-de-datos) |
| Clave de huella (`…fingerprint.key`) | **No**: no rota en V1 | — | [6.5](#65-clave-de-huella) |
| Contraseña de PostgreSQL | Sí, con reinicio de los dos contenedores | Las conexiones abiertas | [6.6](#66-contraseña-de-postgresql) |
| Clave del SMTP (Resend) | Sí | Nada | [6.7](#67-clave-del-smtp-resend) |
| Clave de staging (`staging-key`) | Sí | Las cookies y el smoke de staging | [6.8](#68-clave-de-staging-staging-key) |
| Claves SSH de CI | Sí | Nada si se hace en orden | [6.9](#69-claves-ssh-de-ci) |
| Token de R2 | Sí | Nada si se hace en orden | [6.10](#610-token-de-r2) |
| Claves de age | Sí, con cuidado: las copias viejas siguen cifradas para las claves viejas | Cómo se abren las copias | [6.11](#611-claves-de-age) |

### 6.3 Clave JWT

**Impacto.** La clave firma los access tokens (RS256, 15 minutos). Al cambiarla, los tokens en circulación dejan de valer: la interfaz recibe un `401`, renueva la sesión con el refresh token (opaco, guardado en la base, no depende de esta clave) y repite la petición una vez, así que en la interfaz web no debería notarse. Un cliente de la API que no renueve tendrá que volver a pedir su token.

**Sin transición.** La aplicación admite una ventana (`opswatch.security.jwt.previous-public-key`, la clave pública anterior sigue validando hasta que caducan sus tokens) pero `deploy/compose.yml` no la pasa a la aplicación: usarla exige añadir ese secreto o variable al Compose. Hoy no se puede; el coste es el de arriba. La [arquitectura de seguridad](../security/security-architecture.md#contenido-del-jwt) habla de rotar sin cortar sesiones: con el Compose actual no es así.

```bash
umask 077
s=/etc/opswatch/$E/secrets
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 2> /dev/null > "$s/opswatch.security.jwt.private-key.new"
chown 10001:10001 "$s/opswatch.security.jwt.private-key.new"; chmod 0400 "$s/opswatch.security.jwt.private-key.new"
cp -p "$s/opswatch.security.jwt.private-key" "$s/opswatch.security.jwt.private-key.anterior"
mv -f "$s/opswatch.security.jwt.private-key.new" "$s/opswatch.security.jwt.private-key"
cd /opt/opswatch/$E && dc up -d --force-recreate --no-deps --wait app
```

Esperado: la aplicación `healthy` otra vez (hasta 90 s) y la sesión del navegador sigue entrando. Comprueba con `deploy.sh $E status`. Si no arranca, devuelve la anterior (`mv -f …anterior` sobre la clave) y repite el `up`. Cuando todo funcione, `rm -f "$s"/*.anterior` y actualiza el [paquete de secretos](#58-paquete-de-secretos) (prod).

Si la clave estuvo comprometida: es esto mismo, ya, y después revisa el audit log y los registros en busca de actividad con tokens que no cuadren ([7.7](#77-clave-comprometida)).

### 6.4 Clave de cifrado de datos

**Hoy no se puede rotar.** La clave `opswatch.security.encryption.keys.0` cifra los headers de los monitores y la configuración de los canales (AES-256-GCM). Cada texto cifrado lleva el id de la clave que lo abrió, y el diseño admite varias claves a la vez. Pero:

- `deploy/compose.yml` solo monta la clave `0` y fija `OPSWATCH_SECURITY_ENCRYPTION_ACTIVEKEYID` a `"0"`: no hay forma de añadir una `1` ni de activarla sin cambiar el Compose.
- No existe ninguna herramienta que recifre lo ya guardado con la clave nueva (la [arquitectura de seguridad](../security/security-architecture.md#4-secretos) lo deja fuera de V1), así que la clave vieja tendría que quedar para siempre.

**Lo que no hay que hacer:** sobrescribir `keys.0` con otro valor. Todo lo que ya está cifrado deja de poder leerse (`DecryptionFailedException`) y esos monitores y canales dejan de funcionar. Si la clave se compromete, lo único que cabe hoy es dar por expuestas las credenciales que los usuarios guardaron en headers y canales y avisarles para que las cambien ([7.7](#77-clave-comprometida)). Una rotación real es trabajo de código y de `deploy/compose.yml`: no hay procedimiento.

### 6.5 Clave de huella

**Tampoco rota en V1.** `opswatch.security.fingerprint.key` es la clave del HMAC con el que se buscan las direcciones de los destinatarios de email sin descifrarlas, y con la que se calculan los tokens de baja de los avisos. Cambiarla cambia todas las huellas guardadas y todos los enlaces de baja ya enviados; recalcular las huellas exige descifrar cada dirección y no hay herramienta ([entornos](environments.md#seguridad)). Qué pasa exactamente con los destinatarios ya confirmados no está probado: el código los buscaría por la huella nueva y no los encontraría. No la cambies para «probar».

### 6.6 Contraseña de PostgreSQL

**Impacto.** El usuario `opswatch` de la base cambia de contraseña y los dos contenedores se recrean: unos segundos de corte. Los dos ficheros (`spring.datasource.password` para la aplicación y `postgres.password` para PostgreSQL) llevan **el mismo valor**; `gen-secrets.sh` se niega a seguir si difieren. PostgreSQL solo lee `postgres.password` al inicializar un volumen vacío: cambiarla en el fichero **no** cambia la contraseña de la base, hace falta el `ALTER`.

```bash
umask 077
s=/etc/opswatch/$E/secrets
new=$(openssl rand -hex 24)
printf "ALTER ROLE opswatch PASSWORD '%s';\n" "$new" | docker exec -i "$pg" psql -X -q -v ON_ERROR_STOP=1 -U opswatch -d postgres
printf '%s' "$new" > "$s/spring.datasource.password.new"
printf '%s' "$new" > "$s/postgres.password.new"
unset new
chown 10001:10001 "$s/spring.datasource.password.new"; chown 0:0 "$s/postgres.password.new"
chmod 0400 "$s/spring.datasource.password.new" "$s/postgres.password.new"
mv -f "$s/spring.datasource.password.new" "$s/spring.datasource.password"
mv -f "$s/postgres.password.new" "$s/postgres.password"
cd /opt/opswatch/$E && dc up -d --force-recreate --wait
```

`printf` es una orden interna del shell: el valor no aparece en `ps`. Esperado: los dos contenedores `healthy` y `deploy.sh $E status` con `salud=healthy`. **El orden importa:** el `ALTER` va primero. Si pierdes la sesión entre el `ALTER` y los `mv`, la aplicación no podrá entrar al reiniciarse: repite todo desde el principio con un valor nuevo (el `ALTER` anterior ya no importa). **Pendiente (OW-060):** no se ha ensayado, ni en un runner.

### 6.7 Clave del SMTP (Resend)

**Impacto.** Ninguno si se hace en orden. Una clave de Resend por entorno o compartida, según 2.6.

1. En Resend, crea la clave nueva (sin borrar la vieja).
2. En el servidor:

```bash
s=/etc/opswatch/$E/secrets
(umask 077; IFS= read -rsp "API key nueva de Resend (sin Intro al final): " k; echo; printf '%s' "$k" > "$s/spring.mail.password.new"; unset k)
mv -f "$s/spring.mail.password.new" "$s/spring.mail.password"
/opt/opswatch/bin/gen-secrets.sh $E          # le deja el dueño (UID 10001) y el modo 0400
cd /opt/opswatch/$E && dc up -d --force-recreate --no-deps --wait app
```

3. Comprueba que sale un email (un registro de prueba o «Reenviar verificación») y, solo entonces, revoca la clave vieja en Resend. Si la vieja está comprometida, revócala primero ([7.7](#77-clave-comprometida)): los emails fallan hasta que termines.

### 6.8 Clave de staging (`staging-key`)

**Impacto.** Cierra staging a quien tenga la clave vieja (las cookies `opswatch_staging` dejan de valer) y hace que el smoke de staging falle con 403 hasta que `STAGING_KEY` de GitHub tenga el valor nuevo. Se cambian los dos sitios a la vez. Es también la forma de dar el valor inicial (2.6).

En tu máquina:

```bash
umask 077
openssl rand -hex 32 | tr -d '\n' > staging-key.new
gh secret set STAGING_KEY --env staging < staging-key.new
scp staging-key.new <admin>@<servidor>:staging-key.new
rm staging-key.new
```

En el servidor:

```bash
install -m 0440 -o root -g caddy /home/<admin>/staging-key.new /etc/opswatch/caddy/staging-key
rm /home/<admin>/staging-key.new
/opt/opswatch/bin/caddy-site.sh check
```

Esperado: `La configuración entera de Caddy valida con los sitios de OpsWatch` (comprueba, además, que el usuario de Caddy lee la clave nueva). **No hay que recargar Caddy**: lee el fichero en cada petición, así que la clave nueva vale al momento y la vieja deja de valer. Las personas que usaban staging vuelven a entrar con `https://<dominio-staging>/__access?key=<clave>` (la clave se la pasas por otro canal). **Pendiente (OW-060).**

### 6.9 Claves SSH de CI

**Impacto.** Ninguno si se añade la nueva antes de quitar la vieja. Una clave por entorno; haz primero staging.

En tu máquina:

```bash
umask 077
ssh-keygen -q -t ed25519 -N '' -C opswatch-ci-staging -f ./opswatch-ci-staging.nueva
gh secret set DEPLOY_SSH_KEY --env staging < ./opswatch-ci-staging.nueva
```

En el servidor, añade la pública **como una línea más**, con el mismo `restrict,command="sudo -n /opt/opswatch/bin/gate.sh staging"` y su comentario, a `/home/opswatch-deploy/.ssh/authorized_keys` (con tu editor, como en 2.9). Prueba, en tu máquina y con la clave nueva:

```bash
ssh -i ./opswatch-ci-staging.nueva -o IdentitiesOnly=yes opswatch-deploy@<servidor> status
```

Esperado: la línea de `status` (`entorno=staging …`). Entonces quita del servidor la línea vieja, borra la privada local (`rm ./opswatch-ci-staging.nueva`) y lanza un `workflow_dispatch` ([3.1](#31-a-staging-por-workflow_dispatch)) para ver que el workflow entra. Lo mismo para producción con `prod`, `--env production` y el `gate.sh prod`. Si el servidor se rehizo, cambian también las claves de host: `DEPLOY_KNOWN_HOSTS` ([2.10](#210-github-environments-secretos-y-variables)).

Una clave de CI robada solo puede ejecutar `deploy`, `rollback` y `status` de **su** entorno, pero `deploy` acepta cualquier digest que exista en el registro del proyecto, también uno viejo con fallos conocidos, siempre que el hash de `deploy/` coincida con el instalado (es público: sale del repositorio). Ver [7.7](#77-clave-comprometida).

### 6.10 Token de R2

**Impacto.** Ninguno si se hace en orden: las copias fallan mientras `backup.env` tenga una clave que R2 ya no acepta.

1. En R2, crea un token nuevo limitado al bucket de las copias, con lectura y escritura de objetos. No borres el viejo todavía.
2. Edita `/etc/opswatch/backup.env` (`"${EDITOR:-vi}"`): cambia `RCLONE_CONFIG_R2_ACCESS_KEY_ID` y `RCLONE_CONFIG_R2_SECRET_ACCESS_KEY`. Comprueba `stat -c '%a %U' /etc/opswatch/backup.env` (`400 root`).
3. `backup.sh prod daily` y `restore-check.sh prod` en verde ([5.3](#53-comprobar-que-funcionan)).
4. Borra el token viejo en R2.

### 6.11 Claves de age

Hay dos: la del servidor (`/etc/opswatch/backup.agekey`, la usa `restore-check.sh`) y la personal. Los scripts cifran **cada copia para todas las claves de `BACKUP_AGE_RECIPIENTS`** y exigen que la del servidor esté entre ellas. Lo que ya se copió no cambia: una copia vieja solo se abre con las claves que existían al hacerla. Las semanales viven unas 4 semanas, pero las `predeploy` son las 5 últimas, sin límite de tiempo, así que **la clave vieja se conserva hasta que caduquen todas las copias que solo ella abre**. O se recifran a mano: `age -d -i vieja.key copia.age | age -r <nueva> -o copia-nueva.age`.

**Rotar la del servidor** (lejos de las 03:15 UTC y de los domingos a las 05:00; con un solo trabajo a la vez):

```bash
umask 077
age-keygen -pq=false -o /etc/opswatch/backup.agekey.nueva
age-keygen -y /etc/opswatch/backup.agekey.nueva          # la pública nueva
"${EDITOR:-vi}" /etc/opswatch/backup.env                 # en BACKUP_AGE_RECIPIENTS: la nueva en lugar de la vieja
mv /etc/opswatch/backup.agekey /etc/opswatch/backup.agekey.vieja
mv /etc/opswatch/backup.agekey.nueva /etc/opswatch/backup.agekey
/opt/opswatch/bin/backup.sh prod daily
/opt/opswatch/bin/restore-check.sh prod
```

Entre la edición y los `mv` los scripts fallan (`la clave de … no está entre los destinatarios`): hazlos seguidos. `restore-check.sh` debe pasar con la copia que acabas de hacer; sin esa copia nueva fallaría, porque la diaria anterior estaba cifrada para la clave vieja. Mantén `backup.agekey.vieja` (`0400`, root) hasta que caduquen las copias viejas; con `restore.sh --key` abre las que hagan falta.

**Rotar la personal:** `age-keygen -pq=false -o clave-nueva.key` en tu máquina, la privada al gestor de contraseñas, y su pública en `BACKUP_AGE_RECIPIENTS` en lugar de la vieja (con tu editor). Las copias anteriores solo las abrirá la clave vieja y la del servidor: guarda la vieja hasta que caduquen. **Vuelve a cifrar el [paquete de secretos](#58-paquete-de-secretos)** con la nueva.

---

## 7. Incidentes

En todos: **primero contener, luego arreglar, luego apuntar** lo que pasó. Con la sesión preparada ([1.2](#12-preparar-la-sesión)).

### 7.1 La web no responde

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://<dominio-prod>/actuator/health/readiness
/opt/opswatch/bin/deploy.sh prod status
docker ps -a --format 'table {{.Names}}\t{{.Status}}'
```

| Lo que ves | Qué es | Qué hacer |
|---|---|---|
| `curl` no conecta o expira, y el servidor ni responde a SSH | Servidor caído o red | La consola del proveedor; reinicio; [8.1](#81-actualizaciones-y-reinicio-del-servidor) al volver |
| `docker ps` falla («cannot connect») | Docker caído, parado o sin responder: es de todos los servicios del servidor, no de OpsWatch | `systemctl status docker --no-pager` y `journalctl -u docker --since '15 minutes ago' --no-pager \| tail -n 30`. **No lo arranques ni lo reinicies sin Ricardo**: parar o reiniciar Docker corta a los demás servicios, y los scripts de OpsWatch tampoco lo hacen (con `docker.service` parado, `supervise.sh`, `deploy.sh` y las copias lo dicen y salen sin arrancarlo). Avísale con lo que dicen los dos comandos |
| `curl` da un error de certificado o conexión, y `docker ps` muestra la aplicación `healthy` | Caddy, que es del servidor | `systemctl status caddy --no-pager` y `journalctl -u caddy --since '15 minutes ago' --no-pager \| tail -n 30`. **No lo reinicies ni lo pares desde OpsWatch**: sirve a los demás servicios. Si el fallo es del sitio de OpsWatch (`caddy-site.sh check` lo dice), `caddy-site.sh remove` lo quita con la misma validación, y si no recarga, deja todo como estaba |
| Los contenedores de OpsWatch parados, y `journalctl -t opswatch-supervise --since '1 hour ago'` dice que el firewall no está bien | El vigilante los paró o no los levanta sin firewall | [7.2](#72-el-firewall-de-salida-no-se-aplica) |
| Los contenedores de OpsWatch parados y `/etc/opswatch/$E/stopped` existe | Alguien lo paró a propósito (`supervise.sh stop`) | Si ya pasó la causa ([7.8](#78-queja-por-abuso)), `/opt/opswatch/bin/supervise.sh start $E` |
| Contenedores de OpsWatch parados, sin marca ni mensaje del firewall | El vigilante no corre, o Docker no estaba activo | `systemctl list-timers 'opswatch-supervise@*'`; `systemctl is-active docker`. Con Docker inactivo, el vigilante lo dice y no lo arranca: es del servidor. Si el timer falta, [2.7](#27-primer-arranque-a-mano-y-los-sitios-en-caddy) |
| Caddy bien, `curl` da 502 o 503 | La aplicación no responde | `dc ps`, `dc logs --since 15m app` |
| La aplicación `unhealthy`, PostgreSQL `healthy` | Aplicación | Los registros dicen por qué. Los contenedores no se reinician solos (`restart: "no"`) y el vigilante solo levanta uno que **falta**, no uno `unhealthy`: `dc restart app`. Si vuelve a caer, mira si fue una versión nueva ([4.2](#42-a-mano)) |
| PostgreSQL ausente o `unhealthy` | Base de datos | `dc logs postgres`; casi siempre disco lleno ([7.3](#73-disco-lleno)) |
| Todo `healthy` y `curl` desde fuera falla | DNS, el puerto 443 o el firewall del servidor | `ss -ltnp \| grep -E ':(80\|443) '`, el DNS (`dig +short <dominio-prod>`) y el firewall del proveedor |
| Contenedores caídos sin motivo (el vigilante los levanta en un minuto) | Falta de memoria | `dmesg -T \| grep -i -E 'out of memory\|killed process'`; `docker inspect --format '{{.State.OOMKilled}}' "$app"`; `free -m`. Si falta memoria en el servidor, el kernel mata primero a OpsWatch (`oom_score_adj` positivo): que sea la aplicación no quiere decir que sea ella la que gasta |

Levantar el contenedor no arregla un secreto que falta o una migración que falla: eso se ve en `dc logs app`. Recuerda que el rollback no toca la base ([4](#4-rollback)).

### 7.2 El firewall de salida no se aplica

**Cuándo:** `egress-firewall.sh check` falla, el vigilante dice «El firewall de salida no está bien y no se pudo aplicar», el aviso del disco de Healthchecks llega (`disk-check.sh` lo comprueba cada hora), o tras un reinicio los contenedores de OpsWatch no suben. **Docker y los demás servicios no se ven afectados:** la unidad del firewall ya no es requisito de `docker.service`. Lo que pasa es que OpsWatch se queda parado (el vigilante lo para o no lo levanta) hasta que haya reglas: sin ellas, no corre ([docker.md](docker.md#firewall-de-salida)).

```bash
systemctl status opswatch-egress-firewall --no-pager
journalctl -u opswatch-egress-firewall -b --no-pager | tail -n 30
journalctl -t opswatch-supervise --since '1 hour ago' --no-pager | tail -n 20
```

El motivo suele ser: falta `iptables` o `iptables-restore`, el módulo `ip_tables`, otra ejecución colgada del `flock` o un mensaje de `iptables`. Arregla la causa y prueba (con el visto bueno de Ricardo si hay que aplicar reglas):

```bash
/opt/opswatch/bin/egress-firewall.sh apply      # «Firewall de salida aplicado: 15 rangos bloqueados en 4 bridges»
/opt/opswatch/bin/egress-firewall.sh check      # «Firewall de salida correcto»
```

Esperado: el vigilante levanta OpsWatch en el siguiente minuto (o ya, con `/opt/opswatch/bin/supervise.sh ensure $E`). No hay que tocar Docker.

**Si `check` falla con Docker sano** (reglas quitadas por otro programa, un `ACCEPT` delante en `FORWARD`, una red sin su bridge): el mensaje dice cuál. `apply` repone las reglas. Un salto de `FORWARD` a `DOCKER-USER` que no es el primero lo puso otro programa o lo pone Docker al arrancar: no se corrige desde OpsWatch, porque reiniciar Docker corta a todos los servicios. Se quita la regla que se interpone, o se decide con Ricardo cuándo reiniciar Docker. Una red con otro bridge se recrea (`dc down` y `dc up -d --wait`, sin `-v`: **`-v` borra la base de datos**). `disk-check.sh` lo vigila cada hora y avisa a Healthchecks.

**Último recurso:** si no hay forma de aplicar las reglas, OpsWatch no se levanta, y es a propósito. Para que nada lo levante mientras tanto, `/opt/opswatch/bin/supervise.sh stop $E` (7.8). Quitar las reglas (`egress-firewall.sh remove`) y levantar a mano deja a la aplicación con acceso a la metadata de la nube y a la red privada: solo con el visto bueno de Ricardo, durante el mínimo tiempo, y volviendo a aplicarlas en cuanto se pueda.

### 7.3 Disco lleno

**Cuándo:** el aviso del disco de Healthchecks (más del 80 %), o PostgreSQL se cae por falta de espacio.

```bash
df -h / /var/backups
du -xh --max-depth=1 /var | sort -h | tail -n 8
docker system df
journalctl --disk-usage
```

Qué quita espacio, de menos a más delicado:

1. **El journal**, si es grande: `journalctl --vacuum-size=200M`.
2. **Imágenes viejas.** Tras cada despliegue bueno, `deploy.sh` borra las imágenes de OpsWatch que no son la actual ni la anterior de ningún entorno, una a una y sin `-f` (una imagen en uso no se borra). Quedan unos 300 MB por versión. Si aun así hace falta sitio:

```bash
cat /opt/opswatch/*/image.env /opt/opswatch/*/previous.env             # las que NO se tocan (no llevan secretos)
docker image ls --digests --format 'table {{.Repository}}\t{{.Digest}}\t{{.CreatedSince}}\t{{.Size}}' | grep -E 'REPOSITORY|opswatch'
docker rmi ghcr.io/<propietario>/opswatch@sha256:<digest viejo>        # falla si lo usa un contenedor
```

   Si borras la de `previous.env`, el `rollback` tendrá que bajarla del registro (necesita red y que el registro responda). **Nunca `docker image prune` ni `docker system prune`:** el servidor es de más servicios y borrarían imágenes que no son de OpsWatch.
3. **Registros de Docker:** ya rotan solos (10 MB × 5 ficheros por contenedor). `/var/log/opswatch/` guarda 20 despliegues por entorno.
4. **Copias locales** (`/var/backups/opswatch`): la retención las limita (7 + 4 + 5 por entorno, dos ficheros cada una). No las borres a mano salvo que sepas que están en R2 (`rclone lsf`, [5.3](#53-comprobar-que-funcionan)).
5. **La base de datos** (`docker exec "$pg" psql -U opswatch -d postgres -c "SELECT datname, pg_size_pretty(pg_database_size(datname)) FROM pg_database"`): una `opswatch_antes_<fecha>` olvidada ([5.6](#56-qué-hacer-con-opswatch_antes_fecha)) es lo primero. Si crece la propia, la purga y la retención están en [data-retention](../database/data-retention.md). Hoy el remedio es más disco.

Después: `/opt/opswatch/bin/disk-check.sh` (sale con 0 y avisa a Healthchecks) y, si PostgreSQL se cayó, `dc up -d --wait`. Si no hay forma de liberar sitio, amplía el disco.

### 7.4 Emails que no llegan

**Cuándo:** nadie recibe el email de verificación, o las entregas de avisos fallan. Los emails los manda la aplicación por SMTP (puerto 2587, STARTTLS y autenticación obligatorios).

1. **Registros de la aplicación:** `dc logs --since 1h app | grep -i -E 'mail|smtp'`. Un `535` o `authentication failed` es la clave (6.7); un timeout o `connection refused`, la red; `STARTTLS is required`, el proveedor o el puerto.
2. **Publicaciones pendientes.** Los emails que no salen se reintentan solos. Cuántas hay sin completar:

```bash
docker exec "$app" wget -q -O - http://127.0.0.1:8081/actuator/prometheus | grep '^opswatch_event_publications_incomplete'
```

   Un valor que no baja es un listener que falla una y otra vez ([observabilidad](observability.md)).
3. **El cupo.** Resend con cupo propio tiene límites diarios y mensuales (a 2026-12-21, 100 y 3 000 en el plan gratuito; vuelve a mirarlos). Un registro abierto puede agotarlo, y entonces el proveedor rechaza los envíos. Se ve en su panel. Los límites de registro por IP y por cuenta de la aplicación no lo impiden del todo: para eso está el **interruptor del registro** (OW-061), una fila de `registration_settings`. Cerrarlo, comprobarlo y reabrirlo:

```bash
docker exec -i "$pg" psql -X -U opswatch -d opswatch -v ON_ERROR_STOP=1 -c "UPDATE registration_settings SET registration_open = false"   # cerrar
docker exec -i "$pg" psql -X -U opswatch -d opswatch -c "SELECT registration_open FROM registration_settings"                              # comprobar: f
docker exec -i "$pg" psql -X -U opswatch -d opswatch -v ON_ERROR_STOP=1 -c "UPDATE registration_settings SET registration_open = true"    # reabrir
```

   Surte efecto al momento y en todas las instancias, sin reiniciar: la aplicación lee la fila en cada registro. Con el registro cerrado, `POST /api/v1/auth/register` da `403 registration-closed` y la pantalla de registro lo dice. Detalles:
   - **Sin la fila cuenta como cerrado.** Si alguien vacía la tabla, nadie se registra hasta que vuelva a haber fila: `INSERT INTO registration_settings (registration_open) VALUES (true)`.
   - **Cerrado es para todos**, también para quien recibió una invitación y todavía no tiene cuenta: tiene que esperar a la reapertura. Quien ya tiene cuenta entra y acepta invitaciones igual.
   - La respuesta es la misma tenga cuenta o no el email, y no se manda ningún correo. Cada intento rechazado deja el evento `auth.register.rejected` en el log, con la IP y sin el email ([observabilidad](observability.md#eventos-de-seguridad)).
   - Cerrarlo no deshace lo ya registrado: las cuentas de un abuso se deshabilitan según [7.8](#78-queja-por-abuso).
   - **Un rollback a una versión anterior a OW-061 reabre el registro sin avisar.** Esa versión no conoce `registration_settings` y admite registros aunque la fila diga `false`; pasa igual con la instancia vieja mientras conviven dos versiones durante un despliegue. La fila sigue en `false`, así que el registro se cierra otra vez al volver a la versión nueva. Tampoco tiene `SuspendedMonitorsJob`: lo que ya estaba pausado sigue pausado, pero un monitor que una cuenta deshabilitada reanude con un access token vivo ya no se vuelve a pausar.
4. **DNS del correo** (SPF, DKIM y DMARC del dominio de envío) en el panel del proveedor: un registro que dejó de validar manda el correo a spam o lo rechaza. La clave de Resend revocada o rotada: 6.7.

### 7.5 Certificado que no se renueva

**Cuándo:** el navegador avisa de un certificado caducado, o el test de TLS lo marca. El Caddy del servidor los pide y renueva solo a Let's Encrypt, y guarda certificados y cuenta; esa carpeta es del servidor y **no se toca**.

```bash
echo | openssl s_client -connect <dominio-prod>:443 -servername <dominio-prod> 2> /dev/null | openssl x509 -noout -enddate
journalctl -u caddy --since '24 hours ago' --no-pager | grep -i -E 'error|obtain|renew|acme' | tail -n 30
```

Causas, por orden de frecuencia: el puerto 80 o el 443 cerrados (Let's Encrypt entra por ahí); el DNS cambiado o puesto **con proxy** (el registro debe ser directo); los límites de Let's Encrypt si se pidieron muchos certificados seguidos (espera); o un problema del propio Caddy o de otro sitio suyo, que afecta a todos. Arregla la causa y recarga (`systemctl reload caddy`, con el visto bueno de Ricardo: es el Caddy de todos). **No reinicies Caddy ni borres su almacenamiento:** obliga a pedir todo de nuevo con los límites de Let's Encrypt, para todos los sitios. **Pendiente (OW-060):** la primera renovación real.

### 7.6 Despliegue cortado a medias (`deploying.env`)

**Cuándo:** el servidor se reinició o `deploy.sh` murió (`kill -9`, apagón) en mitad de un cambio, o `ls /opt/opswatch/$E/deploying.env` existe sin que nadie despliegue. Un corte de la conexión SSH **no** corta el despliegue: `deploy.sh` ignora `HUP` y `PIPE`.

```bash
pgrep -af 'opswatch/bin/(deploy|gate)\.sh'     # si sale algo, sigue en marcha: espera
flock -n /var/backups/opswatch/$E/.deploy.lock true && echo libre
cat /opt/opswatch/$E/deploying.env /opt/opswatch/$E/image.env     # no llevan secretos
/opt/opswatch/bin/deploy.sh $E status
```

`deploying.env` guarda la **versión que estaba bien** antes del cambio (más `OPSWATCH_OPERATION=deploy` o `rollback`); `image.env` puede ser la nueva a medias. Con ese fichero presente, el siguiente `deploy` o `rollback` no da por buena la versión a medias: parte de la guardada.

- **Lo normal:** relanza el mismo despliegue (Re-run del job, o `deploy.sh` a mano). Termina bien, o vuelve a la guardada (20), y quita el fichero.
- **Prefieres volver ya:** `deploy.sh $E rollback`. Si lo cortado era un `rollback`, la regla es la de [ci-cd.md](ci-cd.md#deploysh); un segundo corte seguido tampoco da por buena la versión mala.
- **Si ya lo arreglaste a mano** y `image.env` es lo que corre, quita el fichero: `rm /opt/opswatch/$E/deploying.env`. Solo cuando `deploy.sh $E status` y `docker inspect` coincidan con `image.env`.
- **`image.env` no existe** (un 21 sin versión anterior): [4.2](#42-a-mano), «Sin versión anterior».

Los `.new` sueltos los borra `deploy.sh` al empezar.

### 7.7 Clave comprometida

**Primero contener, luego rotar.** Si dudas de si una clave se filtró (un log, una captura, un portátil perdido), trátala como filtrada.

| Qué se filtró | Qué puede hacer quien la tenga | Ahora |
|---|---|---|
| `DEPLOY_SSH_KEY` de un entorno | Desplegar en **ese** entorno cualquier digest del registro del proyecto (también uno viejo con fallos conocidos), volver atrás, y ver el estado. No tiene shell | Quita su línea de `authorized_keys`; luego [6.9](#69-claves-ssh-de-ci). Mira `journalctl -t opswatch-deploy --since '7 days ago'`: cada petición, también las rechazadas, queda ahí. Comprueba `deploy.sh $E status` |
| Clave JWT | Fabricar sesiones de cualquier usuario | [6.3](#63-clave-jwt) ya. Mira los registros y el audit log |
| Clave de cifrado de datos | Con una copia de la base, leer headers de monitores y la configuración de los canales (URL y secretos de webhooks, destinatarios) | No se rota ([6.4](#64-clave-de-cifrado-de-datos)): da por expuestas esas credenciales y avisa a los usuarios para que las cambien |
| Clave de huella | Comprobar si una dirección está entre los destinatarios y fabricar enlaces de baja | Hoy sin rotación ([6.5](#65-clave-de-huella)); riesgo bajo. Anótalo |
| Contraseña de PostgreSQL | Entrar a la base solo desde la red `data` (sin puerto publicado ni salida) | [6.6](#66-contraseña-de-postgresql) |
| Clave de Resend | Mandar correo con el dominio de envío | Revócala en Resend **primero**, luego [6.7](#67-clave-del-smtp-resend) |
| `staging-key` | Entrar a staging | [6.8](#68-clave-de-staging-staging-key) |
| Token de R2 | Leer o borrar copias (las copias van cifradas) | Revócalo en R2 y [6.10](#610-token-de-r2). Revisa que las copias sigan |
| Clave privada de age (servidor o personal) | Abrir las copias que descargue de R2 | Rótala ([6.11](#611-claves-de-age)) y trata esas copias como expuestas: contienen emails, hashes de contraseña y los datos cifrados con la clave AES |
| Un paquete de secretos | La clave de cifrado, la de huella y la JWT | Rota la JWT; el resto, como arriba |
| Acceso SSH de un administrador | Todo | Quita su clave de `authorized_keys`, y rota todo lo anterior |

Después de contener: qué se leyó y cuándo (registros, `journalctl`, el audit log de la aplicación), y apúntalo.

### 7.8 Queja por abuso

**Cuándo:** una persona o una empresa escribe porque OpsWatch hace peticiones a su servidor, o el proveedor del servidor reenvía una queja a su IP. OpsWatch hace peticiones a la URL que pone cualquier usuario registrado, con un `User-Agent` que lo identifica y que lleva una URL de contacto. El límite es de 10 peticiones simultáneas por host de destino y cada monitor, de una cada 30 s como mínimo.

Responde dentro del plazo del proveedor y no la ignores: llega a la cuenta que aloja también a los demás servicios del servidor ([R-24](../roadmap/risk-register.md), [ADR-016](../adr/ADR-016-hosting.md)). Desde OW-061, deshabilitar la cuenta basta para detener sus monitores: la aplicación los pausa sola. **Si hay que parar ya, sin esperar:** `/opt/opswatch/bin/supervise.sh stop prod` (y `staging`) para solo los contenedores de OpsWatch, deja la marca `/etc/opswatch/<entorno>/stopped` y no toca nada más del servidor; con ella, ni el vigilante ni un despliegue lo levantan, y sobrevive a un reinicio. Se deshace con `supervise.sh start <entorno>`. El orden:

1. **Qué host y qué cuentas.** Pide el nombre del host al denunciante y los instantes de las peticiones. Los avisos `monitor.host_concentration` y `egress.blocked` del log ayudan: `dc logs --since 24h app | grep -E 'host_concentration|egress.blocked'`. Los monitores que lo apuntan (solo la parte del host de la URL, sin la query string, que puede llevar un token):

```bash
docker exec -i "$pg" psql -X -U opswatch -d opswatch -c "SELECT id, organization_id, created_by, interval_seconds, created_at FROM monitors WHERE deleted_at IS NULL AND split_part(split_part(url, '://', 2), '/', 1) ILIKE '%<host>%'"
```

2. **Los `OWNER` de esas organizaciones.** Antes de tocar nada: si el creador tiene un cómplice que también es `OWNER`, la organización sigue teniendo un `OWNER` activo y los monitores que creó el cómplice siguen en marcha. Hay que deshabilitar las dos cuentas.

```bash
docker exec -i "$pg" psql -X -U opswatch -d opswatch -c "SELECT m.organization_id, u.id AS user_id, u.email, u.status FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.role = 'OWNER' AND m.organization_id IN ('<organization_id>', '<organization_id>') ORDER BY m.organization_id, u.email"
```

3. **Deshabilitar la cuenta** (o las cuentas) del paso 1, y las de los `OWNER` que correspondan del 2:

```bash
docker exec -i "$pg" psql -X -U opswatch -d opswatch -v ON_ERROR_STOP=1 -c "UPDATE users SET status = 'DISABLED', version = version + 1, updated_at = now() WHERE id = '<id>' AND status = 'ACTIVE'"
```

   Cierra sus sesiones en el siguiente refresh y le impide entrar. **`version = version + 1` es obligatorio:** sin él, si la aplicación está guardando esa cuenta en ese momento, su escritura la devuelve a `ACTIVE` sin dejar rastro (`AccountDisablingIT` lo prueba contra un guardado simultáneo, y prueba también que sin la versión se pierde). `UPDATE 0` quiere decir que la cuenta no existe o ya estaba deshabilitada.

   Qué monitores caen, según [`SuspendedMonitorsJob`](../architecture/monitoring-engine.md#suspensión-de-las-cuentas-deshabilitadas):
   - **Los que creó la cuenta**, en cualquier organización, también si la organización es ajena.
   - **Todos los de las organizaciones que se quedan sin ningún `OWNER` activo**, los haya creado quien los haya creado.

   Consecuencia: si deshabilitas a un miembro de un equipo con otro `OWNER` activo, ese equipo **no puede reanudar** los monitores que creó esa persona (`409 business-rule-violation`) y tiene que crearlos de nuevo.
4. **Comprobar que pararon.** El job corre cada 30 s: en menos de un minuto no empieza ningún check nuevo (cuenta el que estuviera en vuelo, con 30 s de tope). Los monitores de esa cuenta, y todos los de las organizaciones que se quedaron sin `OWNER` activo, deben estar en `PAUSED`, y cada uno deja `monitor.suspended` en el log y un `monitor.paused` sin actor en el audit log de su organización:

```bash
docker exec -i "$pg" psql -X -U opswatch -d opswatch -c "SELECT m.id, m.organization_id, m.created_by, s.status FROM monitors m JOIN monitor_state s ON s.monitor_id = m.id WHERE m.deleted_at IS NULL AND (m.created_by = '<id>' OR m.organization_id IN ('<organization_id>', '<organization_id>')) ORDER BY s.status"
dc logs --since 5m app | grep monitor.suspended
```

   Si siguen sin pausar pasado un minuto: mira que la aplicación corre y que `opswatch.monitoring.suspension.enabled` no es `false` ([environments](environments.md#motor-de-monitoreo)), y los `WARN` «Could not pause suspended monitor» del log (una pausa que falla se repite en la vuelta siguiente). Si la aplicación no está en marcha no hay motor tampoco: no se hace ningún check.
5. **Cerrar el registro** si siguen llegando cuentas del mismo abuso ([7.4](#74-emails-que-no-llegan), punto 3).
6. **Responder.** Que las peticiones ya pararon, que salen de un servicio de monitorización cuyos usuarios eligen sus destinos, y qué se hizo con la cuenta. Guarda la queja, lo que viste y lo que contestaste (el riesgo es R-09 del [registro de riesgos](../roadmap/risk-register.md)).

**Reactivar una cuenta** es el `UPDATE` inverso, también con `version`:

```bash
docker exec -i "$pg" psql -X -U opswatch -d opswatch -v ON_ERROR_STOP=1 -c "UPDATE users SET status = 'ACTIVE', version = version + 1, updated_at = now() WHERE id = '<id>' AND status = 'DISABLED'"
```

**No reanuda nada:** los monitores siguen en `PAUSED` y los reanuda su dueño desde la interfaz o la API.

**Residual aceptado.** El access token de una cuenta deshabilitada vale hasta 15 minutos. En ese rato puede editar un monitor de su organización (cambiar su URL, por ejemplo), pero no crear ni reanudar ninguno: eso da `409`, y el job vuelve a pausar lo que reanude ([T-26](../security/threat-model.md)). Si no puedes esperar, `supervise.sh stop <entorno>` lo corta todo, a **todos** los usuarios de ese entorno, y se deshace con `supervise.sh start <entorno>`. Un `dc stop app` suelto no sirve: el vigilante vuelve a levantarla en un minuto.

Lo que sigue sin probar en un servidor real (**Pendiente (OW-060)**): ni los `UPDATE` ni el job se han ejecutado en staging o producción. El `UPDATE` de `users` está probado contra un guardado simultáneo (`AccountDisablingIT`) y el job contra PostgreSQL con Testcontainers, pero no en un servidor. Antes de usarlos, prueba el `SELECT` y haz el `UPDATE` primero en staging.

### 7.9 El servidor se perdió

[5.5](#55-en-otra-máquina-desde-r2) (restaurar en otra máquina) y [2](#2-alta-del-servidor). Lo que no vuelve con el servidor: los secretos (el [paquete](#58-paquete-de-secretos)), las copias del servidor (están en R2) y la clave de staging. Las claves JWT, de cifrado y de huella solo se recuperan del paquete.

---

## 8. Mantenimiento

### 8.1 Actualizaciones y reinicio del servidor

Las actualizaciones y los reinicios son del servidor, no de OpsWatch: cortan también a los demás servicios, y ningún script de OpsWatch los hace ni los pide. Se coordinan con Ricardo. Lo que OpsWatch necesita saber:

- **Cuándo reiniciar:** el que decide el servidor (un kernel nuevo, `/var/run/reboot-required`), fuera de un despliegue y de las 03:15 UTC.
- **Antes:** nada en curso (`flock -n /var/backups/opswatch/prod/.deploy.lock true && echo libre`) y una copia reciente (`ls -lt /var/backups/opswatch/prod/daily | head -3`).
- **Al volver:** el firewall de salida se aplica antes que Docker (su unidad va antes), y el vigilante levanta los contenedores de OpsWatch en el primer minuto (el timer arranca 30 s tras el arranque). Docker no los levanta: llevan `restart: "no"`.
- **Después:**

```bash
systemctl is-active docker                               # active
/opt/opswatch/bin/egress-firewall.sh check
systemctl list-timers 'opswatch-supervise@*' 'opswatch-*'
docker ps --format 'table {{.Names}}\t{{.Status}}'       # los de OpsWatch, healthy en unos minutos
/opt/opswatch/bin/deploy.sh staging status; /opt/opswatch/bin/deploy.sh prod status
journalctl -t opswatch-supervise --since '15 minutes ago' --no-pager
curl -sS -o /dev/null -w '%{http_code}\n' https://<dominio-prod>/actuator/health/readiness
```

Actualizar el paquete de Docker reinicia el demonio y con él caen todos los contenedores del servidor, también los de OpsWatch: el vigilante los levanta en menos de un minuto. Si algo falla al volver, [7.2](#72-el-firewall-de-salida-no-se-aplica) y [7.1](#71-la-web-no-responde). **Pendiente (OW-060):** primer reinicio real, y su orden con `ufw`/`firewalld` si los hay.

### 8.2 Imágenes viejas

`deploy.sh` las borra tras cada despliegue bueno: quedan la actual y la anterior de cada entorno (`rollback` usa la anterior). Cada versión deja unos 300 MB. Solo se revisan a mano si `disk-check.sh` avisa ([7.3](#73-disco-lleno), punto 2). Staging y producción comparten el almacén de imágenes de Docker, y el servidor tiene además las de los demás servicios: nunca un `prune`.

### 8.3 Prueba de restauración

La semanal es automática (los domingos a las 05:00 UTC, solo producción). Lo que no se hace solo:

- Vigilar el aviso de Healthchecks de `restore-check`: si no llega o llega `/fail`, la copia del domingo no se pudo restaurar.
- Repetirla a mano ([5.3](#53-comprobar-que-funcionan)) tras cambiar las claves de age o de R2, subir de versión de age, rclone o PostgreSQL, o si falla sin motivo claro.
- Una restauración en **otra máquina** ([5.5](#55-en-otra-máquina-desde-r2)) es el único ensayo completo (incluye los secretos y el DNS). No es automática: se ensaya de vez en cuando y se anota cuánto tardó.

### 8.4 Actualizar herramientas y dependencias

- **age y rclone:** cambia la versión y las cuatro sumas en `deploy/bin/install-tools.sh` (de la misma fuente oficial), y en el servidor `install.sh` y `install-tools.sh` (instalan en `/opt/opswatch/tools`).
- **Imágenes de `deploy/` (PostgreSQL):** las sube Dependabot. El Caddy es del servidor y se actualiza con él. Un PR así cambia `deploy/` y por eso el siguiente despliegue dará 11 hasta ejecutar `install.sh` ([3.4](#34-código-11-instalar-un-deploy-nuevo)). Subir de versión mayor PostgreSQL no tiene procedimiento: el volumen es de una versión concreta.
- **Versión de la aplicación:** es un tag ([3.2](#32-a-producción-por-tag)).

---

## 9. Lo que hoy no se puede hacer

Reunido para que nadie lo descubra a las 3 de la mañana:

- **Rotar la clave de cifrado de datos** ni la de huella ([6.4](#64-clave-de-cifrado-de-datos), [6.5](#65-clave-de-huella)): exigen cambiar `deploy/compose.yml` y el código.
- **Rotar la clave JWT con ventana de transición:** `compose.yml` no pasa `previous-public-key` ([6.3](#63-clave-jwt)).
- **Administrar cuentas desde la aplicación:** no hay pantalla ni API de administración, a propósito: un rol de administrador es otra superficie de ataque y con un solo operador no compensa. Deshabilitar una cuenta, reactivarla y cerrar o abrir el registro son `UPDATE` por SQL ([7.4](#74-emails-que-no-llegan), [7.8](#78-queja-por-abuso)); la aplicación hace el resto. Tampoco hay un script que los envuelva.
- **Reanudar los monitores de una cuenta que se reactiva:** reactivarla no reanuda nada. Los reanuda su dueño. Y un equipo no puede reanudar los que creó una persona deshabilitada: tiene que crearlos de nuevo ([7.8](#78-queja-por-abuso)).
- **Abrir el registro solo a quien tiene una invitación:** cerrado es para todos ([7.4](#74-emails-que-no-llegan)).
- **Un rollback de producción por workflow:** solo automático tras un smoke rojo, o a mano en el servidor ([4](#4-rollback)).
- **Dos `rollback` seguidos:** el segundo da 13. Para ir más atrás hay que desplegar un digest concreto.
- **Desplegar a producción otra cosa que un tag** de `main`, y **a staging otra cosa que un commit de `main`**.
- **Restaurar a un instante concreto:** el RPO es de 24 h (más la copia de antes de cada despliegue). No hay archivado de WAL.
- **Vigilar un sitio alojado en el propio servidor:** el firewall de salida lo descarta ([docker.md](docker.md#firewall-de-salida)).
- **Reiniciar o parar Docker, Caddy o el servidor desde un script de OpsWatch:** ninguno lo hace, a propósito (el servidor es de más servicios). Lo que requiere un reinicio se coordina con Ricardo.
- **Volver a una versión anterior a OW-062 en este servidor:** son solo de amd64 y el servidor es arm64.
- **Separar la IP de salida de OpsWatch de la de los demás servicios:** queda fuera a propósito ([ADR-016](../adr/ADR-016-hosting.md)).
- **Una caída de la aplicación recuperada en segundos:** la levanta el vigilante, cada minuto.
