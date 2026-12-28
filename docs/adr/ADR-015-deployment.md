# ADR-015: Despliegue con Compose, Caddy, SSH con comando forzado y copias con age y R2

- **Estado:** Aceptado
- **Fecha:** 2026-12-21
- **Relacionado:** [ADR-016](ADR-016-hosting.md) · [Plan del servidor compartido](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md) · [Plan de la Fase 6](../../PLAN_FASE-6_2026-12-21.md) · [Docker](../devops/docker.md#producción) · [CI/CD](../devops/ci-cd.md) · [Entornos](../devops/environments.md) · [Protección SSRF](../security/ssrf-protection.md) · [ADR-014](ADR-014-frontend-angular.md)

## 1. ¿Qué problema existe?

OpsWatch tiene imagen (`ghcr.io/ricardoord/opswatch`), pero no una forma de ponerla en un servidor. Ricardo decidió el 2026-12-21 publicar la V1 con interfaz en una URL pública, desplegada por tag y recuperable.

Cuatro decisiones dependen unas de otras: cómo corre la pila, quién da la cara a internet, cómo llega una versión nueva y cómo se recuperan los datos. El hosting se decide aparte, en el ADR-016.

## 2. ¿Cuáles son los requisitos?

- Un servidor Linux de 4 GB con staging y producción a la vez. *(Desde OW-063 el servidor es compartido; ver la actualización al final.)*
- Una versión es un digest de imagen. Lo que pasó `ci` es lo que se despliega, sin reconstruir.
- Volver a la versión anterior es redesplegar su digest.
- Los secretos nunca están en Git, ni en la imagen, ni en `docker inspect`, ni en el entorno del proceso.
- El pipeline no puede cambiar el servidor. Si roban su clave, solo se despliega una versión, se vuelve atrás o se mira el estado.
- La aplicación hace peticiones a las URL que pone cualquier usuario registrado. La red del servidor tiene que poder frenar un fallo de SSRF.
- Una copia que nadie ha restaurado no es una copia.
- Costo bajo y operación por una sola persona.
- Todo lo anterior se prueba en un runner de GitHub antes de tener servidor.

## 3. ¿Qué alternativas tenemos?

**Cómo corre la pila:**

- **C1.** **Docker Compose**, un proyecto por entorno.
- **C2.** k3s o Kubernetes de un nodo.
- **C3.** Una plataforma gestionada (Fly.io, Render, Railway).
- **C4.** El jar con systemd, sin contenedores.

**Quién da la cara a internet:**

- **P1.** **Caddy**, con TLS automático.
- **P2.** nginx con certbot.
- **P3.** Traefik, que lee las etiquetas de Docker.

**Cómo llega una versión:**

- **D1.** **SSH con comando forzado**: el pipeline entra con una clave que solo puede ejecutar `gate`.
- **D2.** Un agente en el servidor que baja imágenes solo (Watchtower).
- **D3.** Un runner de GitHub propio en el servidor.
- **D4.** SSH con shell completa.

**Copias:**

- **B1.** **`pg_dump` cifrado con age y subido a Cloudflare R2.**
- **B2.** Solo las instantáneas del proveedor.
- **B3.** Archivado de WAL con pgBackRest o WAL-G.

## 4 y 5. Ventajas y desventajas

| Opción | Ventajas | Desventajas |
|---|---|---|
| **C1 Compose** | Lo que ya se usa en local y en ZAP. Un fichero legible. Cabe en 4 GB. Se prueba tal cual en un runner | Sin alta disponibilidad: un servidor, una caída |
| C2 k3s | Despliegues graduales, reinicios y secretos de serie | Come memoria del servidor (de los 4 GB) y añade una capa entera que operar y asegurar |
| C3 Plataforma | Nada que operar | La aplicación hace peticiones a destinos ajenos: la cuenta del hosting responde por el abuso, y la capa de red no se controla (T-20) |
| C4 jar y systemd | Sin Docker | No es la imagen que pasó Trivy; las dependencias del sistema se instalan a mano |
| **P1 Caddy** | HTTPS y renovación sin configurar certbot. Un Caddyfile corto. Sustituye `X-Forwarded-For` sin `trusted_proxies` | Menos ejemplos que nginx |
| P2 nginx y certbot | Muy conocido | Dos piezas, cron de renovación y más configuración |
| P3 Traefik | Descubre servicios solo | Para eso necesita el socket de Docker: acceso de root al host desde un servicio expuesto |
| **D1 Comando forzado** | La clave robada solo despliega o vuelve atrás, en un entorno. Sin agente nuevo | Hay que escribir y probar `gate` |
| D2 Watchtower | Sin pipeline | Despliega lo que aparezca en el registro, sin aprobación ni copia previa; también necesita el socket de Docker |
| D3 Runner propio | Despliegue por tag sin SSH | Un runner en el servidor ejecuta código de los workflows con acceso al motor de Docker |
| D4 SSH con shell | Lo más simple | Una clave robada es root en el servidor |
| **B1 pg_dump, age y R2** | Se restaura en cualquier máquina con `psql`. age es una herramienta pequeña. R2 no cobra por salida de datos y el token se limita a un bucket | La copia es diaria: se pueden perder hasta 24 h (más la de antes de cada despliegue) |
| B2 Instantáneas | Sin código | Atadas al proveedor, sin cifrar por nosotros, y no se prueban sin restaurar el disco entero |
| B3 WAL | Recuperación a un instante | Más piezas y más cosas que fallan en silencio, para una base pequeña |

## 6. ¿Qué elegimos?

**C1 + P1 + D1 + B1.**

- **Compose.** Un proyecto por entorno (`opswatch-staging` y `opswatch-prod`) con el mismo `deploy/compose.yml`. Aplicación y PostgreSQL, sin puertos publicados.
- **Caddy.** Un proyecto aparte (`opswatch-caddy`) que se une a la red `edge` de cada entorno con IP fija. Es lo único que publica puertos. Staging queda cerrado con una clave.
- **SSH con comando forzado.** La clave de CI entra con `restrict,command="sudo -n /opt/opswatch/bin/gate.sh <entorno>"`, una por entorno, y `sudo` solo permite esas dos líneas. Compose, Caddy y los scripts los instala una persona con `install.sh`; el pipeline solo compara el hash de `deploy/`.
- **Copias.** `pg_dump` diario y antes de cada despliegue de producción, cifrado con age y subido a R2. Una restauración automática semanal en una base desechable.

**Qué existe ya.** OW-056 trae Compose, Caddy, los secretos, `install.sh` y las pruebas en un runner; OW-057, el firewall de salida; OW-058, las copias; y OW-059, el despliegue por SSH: `gate.sh`, `deploy.sh`, `release.yml`, el smoke y sus pruebas, todo en un runner. **No existe todavía el servidor, el usuario de CI, el `sudoers` ni las claves, los environments de GitHub ni el hosting, y `release.yml` no se ha ejecutado de punta a punta**: eso es OW-060, y hasta entonces es código probado por partes, no un despliegue que haya salido.

El hosting quedó fuera de este ADR y se decidió el 2026-12-28 en el [ADR-016](ADR-016-hosting.md): una VM ARM compartida con otros servicios. Eso cambió cuatro cosas de lo que sigue; ver la [actualización](#actualización-2026-12-28-ow-063).

## 7. ¿Por qué?

- **Compose.** Es lo que el proyecto ya usa y prueba. Con un servidor de 4 GB, un orquestador gastaría memoria que necesita la aplicación y no daría nada que hoy haga falta: sin alta disponibilidad, un solo nodo no mejora con Kubernetes.
- **Una imagen, un digest.** `ci` publica `sha-<7>`, y el tag de versión pone sus nombres sobre ese mismo digest. El servidor nunca construye.
- **Caddy.** Resuelve TLS sin piezas extra y, sin `trusted_proxies`, descarta el `X-Forwarded-For` del cliente. La aplicación solo se fía de la IP de ese Caddy.
- **Comando forzado.** Lo peor que hace quien robe la clave es desplegar una versión que ya pasó `ci`, o volver a la anterior.
- **Las redes.** `edge` (Caddy y aplicación, con salida) y `data` (aplicación y PostgreSQL, `internal`). La base no tiene salida a internet ni puerto publicado.
- **Secretos como ficheros.** Montados en `/run/secrets/` con el nombre de la propiedad, `0400` del UID 10001. PostgreSQL arranca como root y tiene su propio fichero de root con el mismo valor.
- **age y R2.** Cifrar antes de subir hace que un bucket robado no abra nada. Se restaura en otra máquina con la clave age.

## 8. ¿Qué costo o complejidad introduce?

- Un servidor, una caída: la disponibilidad es la de ese servidor.
- Staging y producción comparten servidor, memoria y cupo de email. Un staging con abuso afecta a producción.
- Cuatro versiones nuevas que vigilar: Caddy, age, rclone y las imágenes por digest. Dependabot cubre las imágenes de `deploy/`.
- `gate`, `deploy.sh`, `backup.sh` y los demás scripts son código que hay que probar. Por eso `deploy/test/run.sh` los ejercita en un runner con Linux de verdad (OW-057 a OW-059).
- OpsWatch no puede vigilar sitios del propio servidor: tras el DNAT, el destino es una dirección privada. Es un límite aceptado del firewall de salida.
- Caddy y los entornos tienen las mismas IP escritas en dos sitios (`deploy/caddy/compose.yml` y `deploy/env/<entorno>.env`). `checks/proxy.sh` comprueba que coinciden. *(Desde OW-063 son `deploy/caddy/opswatch.caddy` y `deploy/env/<entorno>.env`.)*

## 9. ¿Cómo comprobaremos que funciona?

- `deploy-check` en cada cambio de `deploy/`: levanta los dos entornos detrás de Caddy en un runner, con un SMTP de prueba con STARTTLS y autenticación, y corre `deploy/test/checks/*.sh`. Cada comprobación puede fallar: se probó rompiendo lo que vigila.
- Con OW-056: los dos entornos listos, un `X-Forwarded-For` falso que no cambia la IP que cuenta el límite de login, ningún secreto en `docker inspect` ni en el entorno, y `/actuator/info` y `/actuator/prometheus` cerrados.
- Con OW-057 a OW-059: el firewall de salida (`checks/egress.sh`), la restauración de una copia (`checks/backup.sh`) y el despliegue con vuelta atrás: `checks/gate.sh` (la clave de CI no da shell, ni reenvía puertos, ni sirve para el otro entorno), `checks/deploy.sh` (versión buena, versión que no arranca, copia previa fallida, `deploy/` distinto, dos despliegues a la vez y `rollback`), `checks/promote.sh` (los tags de imagen sobre el mismo digest) y `checks/smoke.sh`.
- En el servidor (OW-060): calificación A en SSL Labs, un email real con SPF, DKIM y DMARC en `pass`, y una restauración desde R2 en otra máquina.

## 10. ¿Qué tendría que pasar para reconsiderarla?

- **Más de un servidor**, o una disponibilidad exigida que un solo nodo no da (por ejemplo, un SLO público): se reconsidera C1 por Nomad o Kubernetes.
- **Perder hasta 24 h de datos deja de ser aceptable** (usuarios que pagan, o datos que no se pueden volver a crear): se pasa a archivado de WAL (B3).
- **Staging y producción dejan de caber en el servidor** (la memoria libre baja de 500 MB de forma sostenida): servidor aparte para staging.
- **La clave de despliegue necesita más de tres operaciones** (`deploy`, `rollback` y `status`): se revisa si el comando forzado sigue siendo el modelo.
- **El hosting elegido trae su propio proxy o su balanceador** (ADR-016): cambia el papel de Caddy y la IP de proxy que acepta la aplicación.

## Actualización 2026-12-28 (OW-063)

El [ADR-016](ADR-016-hosting.md) decidió desplegar en una VM ARM que ya existe y comparte con otros servicios. El texto de arriba se conserva como se decidió; esto es lo que cambió, y en estos puntos manda sobre lo anterior. C1, D1 y B1 siguen como estaban.

| Antes (OW-056 a OW-059) | Ahora (OW-063) |
|---|---|
| **P1 Caddy** en un proyecto de Compose propio (`opswatch-caddy`), que publicaba el 80 y el 443 y se unía a la red `edge` de cada entorno | **P1 Caddy, el del servidor.** OpsWatch aporta `opswatch.caddy` (los dos sitios), que instala `caddy-site.sh` y que el `Caddyfile` del servidor importa con una línea. Ningún contenedor publica puertos. Caddy llega a cada aplicación por su IP fija de la red `edge` (`.2`) |
| La aplicación solo se fiaba de la IP del contenedor de Caddy | Solo se fía del gateway de cada red `edge` (`.1`), que es como ve al servidor. Se acepta que un proceso del propio servidor pueda llamarla igual ([T-58](../security/threat-model.md#56-configuración-secretos-y-host-tb6)) |
| `restart: unless-stopped`; Docker levantaba los contenedores | `restart: "no"`. Los levanta `supervise.sh` (un timer por entorno) tras comprobar el firewall. Una caída de la aplicación tarda hasta un minuto en recuperarse |
| La unidad del firewall era requisito de `docker.service`: si fallaba, Docker no arrancaba | Es `Wants`: Docker arranca igual y lo que se queda parado es OpsWatch |
| `age` y `rclone` en `/usr/local/bin` | En `/opt/opswatch/tools`, y solo los usan los scripts de OpsWatch |
| Límites de memoria para un servidor propio de 4 GB | Topes de CPU, procesos y memoria por contenedor, y `oom_score_adj` positivo: el kernel mata antes a OpsWatch que a un vecino |
| Las imágenes viejas no se borraban | Tras un despliegue bueno quedan la actual y la anterior de cada entorno |
| El Caddy se unía a las redes de los dos entornos, así que el primer arranque de staging necesitaba la red de producción | Sin contenedor de Caddy, staging arranca solo y el pipeline puede hacer el primer despliegue |
| Imagen solo amd64 | Un índice de `linux/amd64` y `linux/arm64` (OW-062). Las imágenes anteriores no arrancan en ARM: no se puede volver a la v0.5.0 en este servidor |

**Costo que se añade a la sección 8.** Compartir servidor es compartir la cuenta que responde por el abuso: riesgo aceptado en el ADR-016 y registrado como R-24. El registro se publica cerrado.

**Cómo se comprueba, además de la sección 9.** `deploy-check` corre en `ubuntu-22.04-arm` y en `ubuntu-latest`, detrás de un Caddy instalado en el sistema y con un servicio vecino. Los checks nuevos son `neighbour.sh`, `supervise.sh` y `limits.sh` ([CI/CD](../devops/ci-cd.md#deploy-check)). El servidor real sigue sin probar (OW-060).

**Reconsideración.** El último punto de la sección 10 (el hosting trae su propio proxy) quedó resuelto: el Caddy del servidor es ese proxy, y el papel de Caddy y la IP del proxy de confianza son los de esta actualización. El resto sigue como estaba.
