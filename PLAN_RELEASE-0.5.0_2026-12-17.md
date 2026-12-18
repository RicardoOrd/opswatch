# Plan de la release v0.5.0 (RELEASE-0.5.0)

**Fecha:** 2026-12-17
**Decisión de negocio (Ricardo):** publicar la v0.5.0, que cierra la Fase 5 (endurecimiento de seguridad) y su milestone, para pasar a la Fase 6 (v1.0.0, V1 desplegada).
**Estado:** terminado el 2026-12-17 (aprobado el mismo día)

Decisiones tomadas:

- **Versiones (Ricardo, 2026-12-17):** tag `v0.5.0` sobre el commit del PR de cierre, con el pom en `0.5.0`. Justo después, `main` pasa a `1.0.0-SNAPSHOT`, no a `0.6.0-SNAPSHOT`, porque el siguiente milestone es la v1.0.0.
- **La regla del SNAPSHOT se generaliza:** `versioning.md` y la plantilla de release dicen hoy `X.(Y+1).0-SNAPSHOT`. Pasan a «la versión del siguiente milestone con `-SNAPSHOT`», que suele ser `X.(Y+1).0`. Va en el PR del SNAPSHOT.
- **Mismo proceso que la v0.4.0:** issue `Release v0.5.0` con la plantilla, PR de cierre `chore(release): …` que es el commit del tag (#103 en la v0.4.0), release de GitHub con notas revisadas a mano y PR del SNAPSHOT (#104).
- **Sin imagen `0.5.0` en GHCR:** como en la v0.4.0, la imagen del tag es `ghcr.io/ricardoord/opswatch:sha-<7>`. Los tags `X.Y.Z` y `X.Y` de `versioning.md` llegan con el CD de la Fase 6.
- **Alertas de CodeQL (Ricardo, 2026-12-17):** las seis de §Hallazgo se descartan en GitHub con su motivo, sin cambiar el código.

**Alcance:** este repo. Las referencias `archivo:línea` son de `main` al 2026-12-17 (`88599a1`). El PR de cierre se prepara en el worktree `.claude/worktrees/release-0.5.0` (rama `chore/release-0.5.0`); la verificación usa el checkout principal en `main`.

## Hallazgo: alertas de CodeQL en `main`

El primer análisis de CodeQL sobre `main` (run 50182915554, tras el merge de #148) abrió 6 alertas: 4 altas y 2 medias. La Definition of Done de la Fase 5 pide «CodeQL sin alertas altas abiertas».

El Registro de OW-042 y la casilla de CodeQL del backlog dicen «0 alertas en la rama». CodeQL corre en los PR y en los push a `main`, nunca en los push a la rama, así que consultar las alertas por la ref de la rama daba 0 sin que hubiera análisis. El PR de cierre lo corrige en los dos sitios.

| Alertas | Regla (severidad) | Sitio | Valoración | Acción |
|---|---|---|---|---|
| #2, #3 | `java/spring-disabled-csrf-protection` (alta) | `SecurityConfiguration.java:49` (cadena de Swagger) y `:68` (cadena de la API) | Decisión de diseño documentada: la API se autentica con `Authorization: Bearer`, que el navegador no añade solo. La única cookie, la del refresh, lleva `SameSite=Strict`, comprobación de `Origin` y solo acepta JSON (T-09, `security-architecture.md` §6, `RefreshApiIT`, `TrustedOriginsTest`). La cadena de Swagger es de solo lectura y `production` la desactiva | Descartar como *won't fix*, con el motivo |
| #4, #5 | `java/tainted-arithmetic` (alta) | `CursorQuery.java:26` y `KeysetQuery.java:23` | `limit + 1` con `limit` acotado de 1 a 200 en el constructor compacto del record: no puede desbordar. CodeQL no ve esa guarda, porque está en otro método | Descartar como *false positive* |
| #6, #7 | `java/log-injection` (media) | `ProblemDetailsHandler.java:120` y `:159` | Se registra `getRequestURI()`, que llega sin decodificar: Tomcat rechaza un CR o un LF crudos en la línea de petición. En `staging` y `production` el log es JSON (ECS), que además escapa los saltos | Descartar como *false positive* |

## Cambios por capa

### Documentación (PR de cierre, el commit del tag)

- `pom.xml:15` → `0.5.0`.
- `README.md:13` (Estado actual) → «v0.5.0 publicada» con un resumen de la fase; `README.md:61` (Qué se hace ahora) → la Fase 6. Las filas de OW-037 a OW-050 ya están en *Implemented*.
- `docs/roadmap/roadmap.md` y `docs/roadmap/backlog.md` → v0.5.0 publicada; corrección de la casilla de CodeQL de OW-042.
- `PLAN_OW-042_2026-12-14.md` → entrada F3 en el Registro: checks obligatorios, alertas de `main` y su triage, y el arreglo de la imagen (#155).
- Este plan, con su Registro.

### PR del SNAPSHOT (justo después del tag)

- `pom.xml:15` → `1.0.0-SNAPSHOT`.
- `docs/development/versioning.md:28` y su checklist, y `.github/ISSUE_TEMPLATE/release.md` → la regla generalizada.

## Pruebas

Criterios de aceptación de la Fase 5 (`docs/roadmap/roadmap.md`), comprobados sobre `main` (`88599a1`) con el jar, `local`, Postgres y Mailpit de Compose y `curl`:

1. **El registro no revela si un email existe:** mismo estado (`202`) y mismo cuerpo con un email nuevo y con uno ya registrado. En Mailpit, el nuevo recibe la verificación y el existente, el aviso de cuenta existente.
2. **Una cuenta sin verificar no inicia sesión:** con la contraseña correcta, `403 email-not-verified`; con una incorrecta, la misma respuesta que con un email inexistente. Tras verificar con el token del email, `200`.
3. **Una invitación caducada no sirve:** con `opswatch.organization.invitations.ttl` corto por línea de comandos, aceptarla después de que caduque da el error del catálogo. Control: una vigente sí se acepta.
4. **Un destinatario externo no recibe avisos hasta confirmar:** un canal de email con una dirección externa y un monitor contra un destino propio en `127.0.0.1` (con `egress.allowed-private-cidrs`) que se tira. Antes de confirmar, la apertura del incidente no le envía nada. Después de confirmar con el enlace del email, la siguiente apertura sí le llega.
5. **Los cambios de rol aparecen en el audit log:** cambiar el rol de un miembro y leer `GET …/audit-log`, con el actor y el rol de antes y de después.
6. **ZAP sin hallazgos altos:** run de `zap.yml` sobre `88599a1` (50188354372), en verde. Ya está comprobado.

Además: `CodeQL` sin alertas altas abiertas tras el triage (`gh api …/code-scanning/alerts?state=open`), y CI en verde en el último commit de `main`.

## Fases

| Fase | Encargo (agente → rutas) | Criterio de aceptación | Despliegue |
|---|---|---|---|
| F0 | Orquestador: descartar en GitHub las 6 alertas de §Hallazgo, cada una con su motivo | `gh api "repos/RicardoOrd/opswatch/code-scanning/alerts?state=open"` → 0 alertas | — |
| F1 (2 en paralelo) | **E1** `tester` → §Pruebas 1 a 5 en el checkout principal, en `main`, sin tocar archivos versionados; evidencias en `.claude/release-0.5.0/verificacion.md` | Cada criterio con su petición, su respuesta y su email; jar y contenedores de OpsWatch apagados al terminar, sin tocar los de otros proyectos | — |
| | **E2** `ejecutor` → borrador de las notas en `.claude/release-0.5.0/notas.md`, con la estructura de las de la v0.4.0 y desde las descripciones de los PR #104 a #155 | Lo revisa el orquestador contra los PR | — |
| F2 | Orquestador: issue `Release v0.5.0` y PR de cierre (§Cambios/Documentación) | CI en verde; merge con squash | — |
| F3 | Orquestador: tag `v0.5.0` y release de GitHub con las notas; PR del SNAPSHOT; cerrar la issue de release y el milestone; nota del vault | Release publicada, CI en verde en `main` y milestone cerrado | — |

## Registro

### F0 y F1 (2026-12-17)

- **F0:** las alertas #2 a #7 se descartaron en GitHub con su motivo: #2 y #3 como *won't fix* y las demás como *false positive*. Quedan 0 alertas abiertas.
- **F1, E1 (`tester`):** los criterios 1 a 5 pasan sobre `88599a1`, con el jar, `local`, `--opswatch.organization.invitations.ttl=90s` y `--opswatch.egress.allowed-private-cidrs=127.0.0.0/8`. El resumen va en las notas de la release; las peticiones y las respuestas quedaron fuera del repo.
  - En el criterio 1, el email repetido era de una cuenta sin verificar: recibió solo el aviso de cuenta existente, la decisión de OW-037. El caso de una cuenta ya verificada no se repitió, para no agotar el límite de 5 registros por hora e IP.
  - Al arrancar, el job de reintento reenvió 3 publicaciones `FAILED` que otras ejecuciones dejaron en la base de Compose. Es el comportamiento de OW-048.
- **F1, E2 (`ejecutor`):** borrador de las notas, contrastado con los PR, el catálogo de endpoints y `openapi.json`. La revisión añadió el triage de CodeQL, corrigió la frase sobre Alpine y conservó el título real del #130.
- **Criterio 6:** el run de `zap.yml` sobre `88599a1` importó 61 URLs para 42 rutas, con `FAIL-NEW: 0`, `WARN-NEW: 0` y `PASS: 120`.

### F2 y F3 (2026-12-17)

- Issue de release #156. PR de cierre #157, mergeado con squash (`091e443`). Sobre ese commit, `ci`, `codeql` y `zap` en verde en `main`, y la imagen `ghcr.io/ricardoord/opswatch:sha-091e443` publicada.
- Tag `v0.5.0` sobre `091e443` y release de GitHub publicada con las notas revisadas. Al publicarla, 0 alertas abiertas de code scanning.
- Este PR pasa `main` a `1.0.0-SNAPSHOT` y generaliza la regla del SNAPSHOT en `versioning.md` y en la plantilla de release.
- Después del merge: cerrar #156 y el milestone v0.5.0, y actualizar la nota del vault.

## Pendiente de decidir

- Nada.
