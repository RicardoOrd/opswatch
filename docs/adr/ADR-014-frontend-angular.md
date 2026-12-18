# ADR-014: Interfaz web en Angular, servida por la aplicación

- **Estado:** Aceptado
- **Fecha:** 2026-12-18
- **Relacionado:** [ADR-004](ADR-004-security-strategy.md) · [ADR-001](ADR-001-modular-monolith.md) · [Roadmap: frontend antes del despliegue](../roadmap/roadmap.md#frontend-antes-del-despliegue) · [Decisiones abiertas](../architecture/open-decisions.md) · [Arquitectura de seguridad](../security/security-architecture.md#6-navegador-cors-csrf-xss-y-cabeceras)

## 1. ¿Qué problema existe?

OpsWatch no tiene interfaz: la API se usa desde Swagger UI y `curl`. Ricardo decidió el 2026-12-18 que la interfaz se hace antes del despliegue y dentro de la v1.0.0 ([roadmap](../roadmap/roadmap.md#frontend-antes-del-despliegue)). La 1.0.0 congela la API `v1`, y el frontend es su primer cliente real: lo que pida cambiar se cambia antes, sin abrir una `v2`.

Quedan por decidir cuatro cosas que dependen unas de otras: el framework, dónde vive el código y cómo llega al navegador, qué pantallas entran y cómo encaja con la seguridad ya decidida.

Tres restricciones que ya existen condicionan la respuesta:

- La cookie del refresh token es `SameSite=Strict` ([ADR-004](ADR-004-security-strategy.md)): la interfaz y la API tienen que ser del mismo sitio.
- La API responde con la CSP `default-src 'none'; frame-ancestors 'none'`. Una interfaz necesita scripts, estilos y recursos propios.
- Dos refresh simultáneos con la misma cookie cierran la sesión por la detección de reutilización (ADR-004, sección 8). Con varias pestañas abiertas, eso pasa.

## 2. ¿Cuáles son los requisitos?

- La interfaz usa la API pública, sin atajos del servidor: es su primer cliente real.
- Mismo origen que la API, también en local con `java -jar`.
- Una sola versión de interfaz y API por release: una imagen por tag ([versionado](../development/versioning.md#imágenes-docker)).
- El access token solo en memoria; el refresh en la cookie `HttpOnly`; refresh serializado entre pestañas (ADR-004).
- CSP estricta para la interfaz: sin `unsafe-inline` ni `unsafe-eval`.
- Un cambio de API y el cambio de sus tipos en el cliente van en el mismo PR.
- `./mvnw -B verify` sigue siendo la puerta única: ni la CI ni otra máquina necesitan Node instalado.
- Un framework que Ricardo domine. Coherente con el portafolio: Spring con Angular es una pareja habitual en las ofertas Java.
- Toda la API tiene pantalla antes de que la 1.0.0 la congele.
- Ninguna tecnología nueva sin un ADR con un disparador medible ([ADR README](README.md)): el disparador aquí es la 1.0.0 congelando la API.

## 3. ¿Qué alternativas tenemos?

**Framework:**

- **F1.** **Angular 22** (última estable en npm: 22.3).
- **F2.** React 19 con Vite 8.
- **F3.** Vue 3.5 con Vite 8.
- **F4.** HTML renderizado en el servidor (Thymeleaf y htmx).

**Dónde vive y cómo se sirve:**

- **D1.** **Carpeta `frontend/` en este repo**, construida por Maven y servida por Spring Boot desde el jar.
- **D2.** Imagen aparte con los estáticos servidos por Caddy, que manda `/api` a la aplicación.
- **D3.** Repo aparte.

## 4 y 5. Ventajas y desventajas

**Framework**

| Opción | Ventajas | Desventajas |
|---|---|---|
| **F1 Angular 22** | Router, `HttpClient` con interceptores (lo que necesita el refresh serializado de ADR-004), formularios tipados y estructura uniforme en una sola dependencia de base. Componentes standalone y signals. Ricardo lo domina. Pareja clásica con Spring en las ofertas Java | Curva y tamaño de base mayores que una librería. Menos mercado general que React |
| F2 React 19 + Vite 8 | Más mercado y más ecosistema | Hay que elegir router, capa de datos y formularios por separado: más decisiones, más dependencias que vigilar |
| F3 Vue 3.5 + Vite 8 | Curva suave, buena ergonomía | Mismas decisiones sueltas que React (router, estado) y menos peso en las ofertas Java |
| F4 Thymeleaf + htmx | No necesita Node. El mismo origen sale gratis | Exige sesión en el servidor, que choca con ADR-004 (JWT sin estado; solo `refresh` y `logout` dependen de una cookie). La interfaz no usaría la API pública: no sería su primer cliente real y el objetivo de congelar `v1` con un cliente real se pierde |

**Despliegue**

| Opción | Ventajas | Desventajas |
|---|---|---|
| **D1 Dentro del jar** | **Una imagen por tag**: interfaz y API siempre en la misma versión. Mismo origen en local con `java -jar`, sin proxy. Un cambio de API y su pantalla van en un PR. Caddy no cambia | Node dentro del build de Maven. Un despliegue de solo interfaz arrastra la imagen entera. Spring tiene que servir estáticos y una CSP propia |
| D2 Imagen aparte con Caddy | Spring queda solo como API. La interfaz se despliega sin tocar la aplicación | Dos imágenes por tag que pueden desalinearse. En local hace falta Caddy o un proxy para tener el mismo origen |
| D3 Repo aparte | CI y versiones independientes | Un cambio de API y su pantalla van en dos PR de dos repos. Los tipos del cliente dependen de publicar la especificación entre repos |

## 6. ¿Qué elegimos?

**F1 y D1**, con el alcance y el diseño siguientes.

### Stack

Angular 22 con componentes standalone, signals, TypeScript estricto y el builder `@angular/build` del CLI. El código vive en `frontend/`. Maven lo construye con `frontend-maven-plugin` (Node y npm fijados, `npm ci`) y copia el resultado a `target/classes/static`. Spring Boot lo sirve desde el jar.

### Alcance

- **Primera entrega: el recorrido de la demo.**
  - Cuenta: registro, verificación de email, login y reset de contraseña.
  - Organizaciones y proyectos.
  - Monitores: crear, editar, pausar, reanudar y borrar, con su detalle (checks, uptime y latencia).
  - Incidentes: lista, timeline y acknowledge.
  - Canales de notificación: email con sus destinatarios y webhook.
- **Segunda entrega, también antes de la 1.0.0:** miembros e invitaciones, audit log y perfil.

Toda la API tiene pantalla antes de que la 1.0.0 la congele. Tiempo real y páginas de estado siguen en la Fase 8.

### Rutas y seguridad

La interfaz usa rutas de navegador. Toda petición `GET` que no sea `/api/**`, `/actuator/**`, la documentación de la API ni un fichero estático devuelve `index.html`.

Hoy la cadena de la API (`identity/security/SecurityConfiguration.java`) termina en `anyRequest().authenticated()` y aplica la CSP `default-src 'none'; frame-ancestors 'none'` (`API_CSP`), y una cadena aparte (`@Order(1)`) sirve Swagger. La interfaz tendrá **su propia cadena** con `permitAll` para esos `GET`. La cadena de la API conserva la suya sin cambios.

### CSP de la interfaz, con nonce

Angular inyecta `<style>` en tiempo de ejecución. En lugar de `style-src 'unsafe-inline'`:

- la aplicación sirve `index.html` con un **nonce por petición** (atributo `ngCspNonce` en el componente raíz);
- la cabecera `Content-Security-Policy` repite ese nonce;
- sin `unsafe-inline` ni `unsafe-eval`; scripts solo de `'self'`; `connect-src 'self'`; `frame-ancestors 'none'`.

Por el nonce, `index.html` va con `Cache-Control: no-store`. Los ficheros con hash en el nombre van con `max-age` de un año e `immutable`.

### Autenticación (ADR-004)

- El access token vive solo en memoria: nunca en `localStorage` ni en `sessionStorage`.
- Un interceptor de `HttpClient` añade `Authorization: Bearer`. Ante un `401`, hace **un único refresh y un solo reintento**.
- Al cargar la página, un refresh recupera la sesión desde la cookie.
- Los refresh se serializan **entre pestañas** con la Web Locks API (`navigator.locks`).
- La cookie es `opswatch_refresh`, `HttpOnly; Secure; SameSite=Strict`, con `Path=/api/v1/auth` (`identity/web/RefreshTokenCookies.java`).

### Contrato con la API

- Los tipos TypeScript se generan con `openapi-typescript` desde `docs/api/openapi.json` (la especificación normalizada que ya comprueba `OpenApiSpecIT`) y no se editan a mano.
- Servicios propios y finos sobre `HttpClient`.
- Un cambio de API y el cambio de sus tipos van en el mismo PR. La CI regenera los tipos y falla si hay diferencias.
- Los errores son Problem Details (RFC 9457) y la interfaz los muestra a partir de su `code` ([guía de API](../api/api-guidelines.md#8-formato-de-error-problem-details-rfc-9457)).

### Desarrollo local

`ng serve` con un proxy de `/api` a `http://localhost:8080`: el navegador ve un solo origen (`http://localhost:4200`) y no hace falta CORS.

Pero `refresh` y `logout` solo aceptan un `Origin` que sea el del emisor del JWT (`http://localhost:8080` en el perfil `local`) o que esté en la lista CORS (`TrustedOrigins`), y hoy ningún perfil configura esa lista. El perfil `local` tiene que añadir `http://localhost:4200` a `opswatch.security.cors.allowed-origins`, o con `ng serve` la sesión no se recupera ni se cierra. Con `java -jar` no hace falta: la interfaz sale del mismo origen que el emisor, y en producción también.

La cookie `Secure` vale en `http://localhost` en Chromium y Firefox, pero WebKit la descarta: las pruebas en WebKit necesitan HTTPS (un proxy HTTPS de prueba).

### Pruebas

- Unitarias con Vitest (el runner por defecto del CLI de Angular) y lint con angular-eslint, dentro del build de Maven.
- E2E con Playwright (Chromium y WebKit con viewport de iPhone) contra el jar, en un job de CI propio, con comprobaciones de accesibilidad con axe.

### CI y dependencias

- CodeQL añade `javascript-typescript` (hoy solo `java-kotlin`, en `.github/workflows/codeql.yml`).
- Dependabot añade el ecosistema `npm` para `frontend/`. Sus PR se rehacen con commit propio, como los demás.

### Fuera de este ADR

- El sistema visual y una posible librería de componentes se eligen con las maquetas (dos direcciones). Si añaden una dependencia, la registra un ADR aparte.
- El idioma de la interfaz tampoco se fija aquí.
- Las versiones exactas (Node LTS, Playwright, `frontend-maven-plugin`) se fijan al implementar, preguntando a Ricardo antes, como dice la regla del repo.

## 7. ¿Por qué?

- **Angular.** Trae lo que el diseño necesita sin elegir piezas: el interceptor de `HttpClient` es el sitio natural del refresh serializado, los formularios tipados cubren las pantallas de alta y edición, y el router las rutas con guardas. React tiene más mercado, pero obliga a decidir router, datos y formularios por separado. Ricardo domina Angular, y la pareja con Spring es coherente con el portafolio.
- **Descartar Thymeleaf y htmx.** No necesita Node y el mismo origen sale gratis, pero obliga a una sesión en el servidor. Eso contradice ADR-004, y la interfaz dejaría de ser el primer cliente real de la API que la 1.0.0 va a congelar.
- **Dentro del jar.** Una imagen por tag garantiza que interfaz y API nunca se desalineen, y el mismo origen sale también en local. Es lo que exige la cookie `SameSite=Strict`, sin depender de que Caddy esté en el camino. La imagen aparte da independencia de despliegue que hoy no se necesita; el repo aparte parte un cambio de API y su pantalla en dos PR.
- **Cadena de seguridad propia.** La CSP de la API (`default-src 'none'`) es correcta para JSON y no puede servir una interfaz. Aflojarla para todos debilitaría la API. Una cadena aparte deja la API intacta, con el mismo patrón que ya usa Swagger.
- **Nonce en lugar de `unsafe-inline`.** Angular necesita inyectar estilos al ejecutarse. El nonce por petición lo permite sin abrir la CSP a cualquier estilo en línea. El precio es que `index.html` no se cachea.
- **Web Locks.** ADR-004 elige la detección estricta de reutilización frente a un periodo de gracia, y deja al cliente la tarea de serializar sus refresh. `navigator.locks` lo hace entre pestañas del mismo origen sin estado compartido en el servidor.
- **Tipos generados desde `openapi.json`.** El fichero ya es la fuente de verdad que comprueba `OpenApiSpecIT`. `openapi-generator` (`typescript-angular`) se valoró y se descartó: genera mucho código propio y añade un generador en Java al build.
- **Pruebas dentro de `verify`.** Mantiene una sola puerta, sin que nadie ejecute el frontend aparte.

## 8. ¿Qué costo o complejidad introduce?

- **Node dentro del build de Maven.** `./mvnw -B verify` tarda más. Conviene una propiedad de Maven que permita saltar el frontend en el ciclo del backend.
- **Una cadena de seguridad y una CSP más** que mantener, con su nonce por petición y su regla de caché.
- **Un endpoint nuevo para la matriz.** El controlador que sirve `index.html` necesita su fila en `EndpointAuthorizationMatrixIT` ([cómo se añade](../testing/testing-strategy.md#cómo-añadir-un-endpoint-a-la-matriz-de-autorización)).
- **La lista CORS de `local`.** La fila de `docs/devops/environments.md` dice `http://localhost:5173`, pero ningún perfil la configura. Al implementar pasa a `http://localhost:4200`, el puerto de `ng serve`. No es por CORS: `TrustedOrigins` usa esa lista para aceptar `refresh` y `logout`.
- **Dependabot `npm`.** Sus PR se rehacen a mano con commit propio, y eso es un costo real y continuo.
- **Un despliegue de solo interfaz arrastra la imagen entera**: un cambio de texto implica una release de la aplicación.
- **Pruebas en WebKit** con HTTPS de prueba, por la cookie `Secure`.
- Dos superficies de análisis (CodeQL `javascript-typescript`) y de dependencias (npm) donde antes había una.

## 9. ¿Cómo comprobaremos que funciona?

- El jar de `./mvnw -B verify` sirve la interfaz: `GET /` devuelve `index.html` con la CSP de la interfaz y su nonce, y `/api/v1/**` conserva `default-src 'none'`.
- E2E del recorrido de la demo en Chromium y WebKit: registro, verificación, login, organización, proyecto, monitor, incidente con acknowledge.
- Recargar la página conserva la sesión, también con `ng serve` y su proxy.
- Dos pestañas que refrescan a la vez no cierran la sesión.
- Los tipos de la API están al día en la CI: regenerarlos no produce diferencias.
- axe sin violaciones graves.
- Los presupuestos de tamaño por defecto del CLI de Angular se cumplen.
- Matriz de autorización completa con el endpoint nuevo.

## 10. ¿Qué tendría que pasar para reconsiderarla?

- **La interfaz necesita desplegarse sin la API** (otra frecuencia de cambios, una CDN): pasar a la imagen aparte (D2).
- **Llega el gateway de la Etapa 3:** evaluar el patrón BFF (ADR-004) y mover la interfaz detrás de él.
- **El build del frontend alarga de forma notable el job `build` de la CI:** separarlo en su propio job o artefacto. Umbral propuesto: que el job `build` crezca más de un tercio respecto a su duración antes del frontend.
- **La CSP con nonce bloquea algo imprescindible** que no se resuelve con una excepción acotada.
