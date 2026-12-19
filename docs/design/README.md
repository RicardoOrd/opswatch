# Sistema de diseño de la interfaz web

Estado: dirección A «Ledger» elegida, todavía sin implementar en `frontend/` (F1) · Última revisión: 2026-12-18

Este documento recoge el sistema de diseño de la interfaz web de OpsWatch: paleta clara y oscura con sus contrastes, tipografía, espacios, movimiento, glifos de estado, foco y tema, más las capturas de referencia. Lo leen las fases que construyen la interfaz ([ADR-014](../adr/ADR-014-frontend-angular.md)). Nada de lo que describe existe aún en `main`: es el diseño que se va a implementar.

Los valores salen de las maquetas de la dirección A. Donde el documento y una maqueta difieran, manda el documento. Cuando exista `frontend/` (F1), manda su código, y este documento se actualiza en el mismo PR.

Las capturas usan datos de demostración (la organización ficticia CharityLink), no datos de la API.

## Correcciones respecto a las maquetas

Dos valores de las maquetas estaban mal y aquí van corregidos:

- **Borde de controles en claro.** Las notas de las maquetas traen en su primera tabla `#8A8472`, un valor viejo. El válido es `#837d6b` (`--edge`): con el viejo, el borde de un campo sobre un panel tonal (`--paper-2`) daba 2,98 y no llegaba a 3.
- **`--shimmer` en claro.** En la hoja de estilos de la maqueta el valor claro se referencia a sí mismo (`light-dark(var(--shimmer), …)`), así que en claro el brillo de los esqueletos no se pintaba. Aquí el valor claro es `rgb(251 249 244 / 0.6)` (`--surface` al 60 %). Hay que comprobarlo a ojo en la galería de la fase que construya los esqueletos de carga.

## Lectura de la dirección y principios

OpsWatch es una herramienta de trabajo para quien está de guardia. La dirección A la trata como un informe financiero: papel, tinta y tablas de libro mayor («Ledger»). Hay tema claro («papel») y oscuro («papel de noche»), con la misma estructura y los mismos tokens, solo con otros valores.

- **Papel y tinta llevan la interfaz.** Fondo cálido y neutro, texto en tinta. Nada de grafito frío ni de blanco puro.
- **El color solo marca estados, y siempre con forma propia más etiqueta de texto.** El color nunca va solo: un estado se reconoce por su forma y por su palabra aunque se vea en escala de grises.
- **El rojo de `Down` es el único acento.** Es el único estado que pide acción inmediata. Los botones primarios son de tinta, no de color.
- **Sin tarjetas, sin degradados, sin glass, sin emoji.** Se agrupa por espacio y por tono (paneles tonales), no por cajas. Las únicas líneas son las reglas del «informe» (ver [razones de diseño](#razones-de-diseño)).
- **Dato frente a texto.** Lo que es dato (URL, milisegundos, códigos, horas, cifras) va en monoespaciada; el texto, en la grotesca.
- **Los iconos ayudan, no decoran.** Se usan en el menú, las acciones y copiar. Un estado nunca usa un icono de librería: tiene sus formas propias.

## Paleta

Un solo juego de tokens con dos valores: `light-dark(claro, oscuro)`. Los valores de la tabla son los de la hoja de estilos de la maqueta, salvo el claro de `--shimmer` (ver [correcciones](#correcciones-respecto-a-las-maquetas)).

| Token | Claro | Oscuro | Uso |
|---|---|---|---|
| `--paper` | `#f5f0e6` | `#1b1915` | Fondo de la página; también el interior de los nodos del timeline y el texto sobre tinta (botón primario, ficha activa, tooltip) |
| `--paper-2` | `#ece5d6` | `#24211c` | Panel tonal: cabecera, pie, fichas de resumen, paneles, avisos informativos, estados vacíos, citas; fondo de fila en hover y de ítem de menú en hover |
| `--paper-3` | `#e2d9c6` | `#2f2b25` | Tono más hondo: hover de ficha y de selector, avatar, esqueletos, botón deshabilitado, botón secundario pulsado |
| `--surface` | `#fbf9f4` | `#2a2620` | Lo que se levanta: campos de texto, menús, toast, diálogo; texto sobre el botón destructivo sólido |
| `--ink` | `#1c1a16` | `#f0eadd` | Texto principal, botón primario, anillo de foco, reglas gruesas, línea del gráfico, ficha activa |
| `--ink-2` | `#4a463d` | `#c9c2b3` | Texto secundario: cabeceras de tabla, URL, migas, descripciones |
| `--ink-3` | `#645f53` | `#a39c8c` | Texto terciario: ayudas, captions, placeholders, ejes y umbral del gráfico |
| `--rule` | `#d3cab6` | `#3b362f` | Separadores de fila, rejilla del gráfico, borde del botón secundario deshabilitado. Decorativo, no identifica un control |
| `--edge` | `#837d6b` | `#7f7969` | Borde de campos y botón secundario, líneas guía punteadas, línea del timeline. Identifica un control: mínimo 3 |
| `--disabled` | `#7a756a` | `#7c7566` | Texto deshabilitado |
| `--ink-hover` | `#3a362d` | `#d8d1c2` | Fondo del botón primario en hover |
| `--ink-press` | `#000000` | `#bdb6a6` | Fondo del botón primario pulsado |
| `--up` | `#1c6b3a` | `#7bd196` | Texto y glifo de Up y de Resolved |
| `--up-bg` | `#dde9d8` | `#1f3426` | Tono de la insignia de Up y de Resolved |
| `--deg` | `#855000` | `#e3ae52` | Texto y glifo de Degraded y de Acknowledged; marcas degradadas del gráfico |
| `--deg-bg` | `#f0e0b8` | `#3a2d12` | Tono de la insignia de Degraded y de Acknowledged |
| `--down` | `#b0241a` | `#ff8f82` | Texto y glifo de Down y de Open; errores; botón destructivo; marcas de fallo del gráfico |
| `--down-bg` | `#f1d7cf` | `#3f201b` | Tono de la insignia de Down y de Open, avisos, errores de formulario, banda de fallo del gráfico |
| `--paused` | `#58554c` | `#b9b3a5` | Texto y glifo de Paused |
| `--paused-bg` | `#e2ded3` | `#2f2d28` | Tono de la insignia de Paused |
| `--pending` | `#40506e` | `#93a9d3` | Texto y glifo de Pending |
| `--pending-bg` | `#dce1ea` | `#232c3c` | Tono de la insignia de Pending |
| `--on-down` | `#5b1710` | `#ffd9d3` | Texto de aviso sobre `--down-bg` |
| `--down-strong` | `#8f1c14` | `#ffb0a6` | Hover del botón destructivo sólido |
| `--sh` | `rgb(28 26 22 / 0.18)` | `rgb(0 0 0 / 0.55)` | Sombra difusa de menús, toast y diálogo (lo único que flota) |
| `--sh-line` | `rgb(28 26 22 / 0.2)` | `rgb(0 0 0 / 0.7)` | Sombra fina de 1 px que acompaña a la difusa |
| `--scrim` | `rgb(28 26 22 / 0.5)` | `rgb(0 0 0 / 0.62)` | Velo detrás del diálogo (`::backdrop`) |
| `--shimmer` | `rgb(251 249 244 / 0.6)` | `rgb(240 234 221 / 0.07)` | Brillo que cruza los esqueletos de carga |

Notas de la paleta:

- En oscuro los estados suben de luminosidad (el mismo tono, más claro) y sus tonos pasan a fondos oscuros teñidos. Así la insignia sigue siendo «texto de estado sobre su tono».
- La tinta oscura es crema (`#f0eadd`), no blanco; el fondo es un marrón casi negro (`#1b1915`) que responde al papel.
- En oscuro las sombras pesan más y el diálogo usa un velo negro al 62 %.
- El texto de un aviso rojo usa `--on-down`, no `--ink` ni `--down`: es el único par pensado para leerse sobre `--down-bg`.

## Contrastes medidos

Fórmula WCAG 2.x. Mínimos: **4,5** para texto y **3** para componentes y marcas del gráfico. Ningún par falla. La hoja de componentes de las maquetas (`parts`) calcula estos 36 pares en vivo en cada tema; en la interfaz real, la tabla de contrastes se vuelve a medir con los valores de `frontend/` antes de cambiar un token.

| Par | Mínimo | Claro | Oscuro |
|---|---|---|---|
| `--ink` sobre `--paper` · `--paper-2` · `--surface` | 4,5 | 15,30 · 13,85 · 16,51 | 14,64 · 13,38 · 12,54 |
| `--ink-2` sobre `--paper` · `--paper-2` | 4,5 | 8,27 · 7,49 | 9,90 · 9,05 |
| `--ink-3` sobre `--paper` · `--paper-2` · `--paper-3` · `--surface` | 4,5 | 5,60 · 5,07 · 4,53 · 6,04 | 6,43 · 5,87 · 5,15 · 5,51 |
| Estados sobre `--paper` (up, deg, down, paused, pending) | 4,5 | 5,75 · 5,88 · 5,94 · 6,56 · 7,14 | 9,53 · 8,73 · 7,94 · 8,40 · 7,40 |
| Estados sobre `--paper-2` (fila en hover) | 4,5 | 5,21 · 5,32 · 5,38 · 5,94 · 6,46 | 8,71 · 7,98 · 7,26 · 7,68 · 6,76 |
| Insignias: estado sobre su tono (up, deg, down, paused, pending) | 4,5 | 5,20 · 5,11 · 4,93 · 5,54 · 6,18 | 7,23 · 6,68 · 6,63 · 6,58 · 5,92 |
| `--on-down` sobre `--down-bg` | 4,5 | 9,75 | 11,24 |
| Botón primario (`--paper` sobre `--ink`) · hover | 4,5 | 15,30 · 10,59 | 14,64 · 11,55 |
| Botón destructivo sólido (`--surface` sobre `--down`) · hover | 4,5 | 6,41 · 8,51 | 6,80 · 8,60 |
| Borde de control (`--edge`) sobre `--paper` · `--surface` · `--paper-2` | 3 | 3,62 · 3,91 · 3,28 | 4,05 · 3,47 · 3,70 |
| Gráfico: línea y foco (`--ink` sobre `--paper`) | 3 | 15,30 | 14,64 |
| Gráfico: marcas de fallo sobre su banda · sobre la página | 3 | 4,93 · 5,94 | 6,63 · 7,94 |
| Gráfico: marcas degradadas sobre la página | 3 | 5,88 | 8,73 |

Excepciones, fuera de la regla a propósito:

- **Texto deshabilitado** (`--disabled`, `#7a756a` sobre `--paper-3` en claro): el texto deshabilitado no exige contraste. Sigue siendo legible y lo acompaña `cursor: not-allowed`.
- **Separadores decorativos** (`--rule`): las filas, la rejilla del gráfico y los `hr` de los menús. Un borde que identifica un control usa `--edge` (3 o más). El borde de campo no se usa sobre `--paper-3`; en hover, el botón secundario cambia a borde de tinta.

## Tipografía

| Uso | Familia | Pesos | Origen y licencia |
|---|---|---|---|
| Interfaz | Schibsted Grotesk (latin) | 400, 500, 600, 700 | `@fontsource/schibsted-grotesk` · OFL 1.1 |
| URL, números, códigos, horas | IBM Plex Mono (latin) | 400, 500, 600 | `@fontsource/ibm-plex-mono` · OFL 1.1 |
| Iconos (peso regular) | Phosphor Icons 2.1.1 | no aplica | `@phosphor-icons/core` · MIT |

Los textos de las tres licencias acompañan a los ficheros cuando F1 los copie a `frontend/`. Las fuentes y los iconos se sirven desde el propio origen (la CSP no admite CDN: `font-src 'self'`). Los iconos son rutas SVG de un `viewBox` de 256, con `fill="currentColor"` y `aria-hidden="true"`.

Fallbacks: `--font-ui: "Schibsted Grotesk", "Segoe UI Variable Text", sans-serif` y `--font-mono: "IBM Plex Mono", ui-monospace, monospace`. Todas las `@font-face` llevan `font-display: swap`.

Razón de la grotesca: nació para un periódico, tiene carácter sin ser decorativa y funciona bien en tamaños de tabla. Razón de la mono: el cero con punto y el trazo de máquina de contabilidad separan lo que es dato de lo que es texto. Phosphor, en vez de Lucide, para no llevar el aspecto de librería por defecto.

### Tamaños

Cuerpo: **15 px / 1,45**, peso 400 (16 px en móvil, hasta 760 px de ancho). El resto de tamaños que usa la maqueta:

| Elemento | Tamaño y peso | Notas |
|---|---|---|
| Título de página (`h1`) | 36 px / 1,08 · 700 | `letter-spacing: -0.02em`; 30 px en móvil |
| Título de la pantalla de inicio de sesión | `clamp(34px, 4.2vw, 56px)` / 1,04 · 700 | `-0.03em`; 34 px en móvil |
| Título del formulario de inicio de sesión (`h2`) | 28 px · 700 | `-0.02em` |
| Título de estado vacío y de diálogo (`h2`) | 22 px · 700 | `-0.01em` el del estado vacío |
| Título de sección (`h2`) | 18 px / 1,2 · 700 | `-0.01em`; regla de 1 px encima |
| Título de panel y de entrada del timeline (`h3`) | 16 px · 700 | |
| Marca (wordmark) | 20 px · 700 | `-0.02em` |
| Cifra de las fichas de resumen | mono 44 px / 1 · 500 | `-0.03em`; 26 px en móvil |
| Navegación, botones, tablas, menús, toast | 14 px | Botón 600; navegación 500 (700 la página actual); menú móvil a 16 px |
| Campos de texto | 15 px | 16 px en móvil (evita el zoom de iOS) |
| Cabecera de tabla, caption, ayuda, insignia, tooltip | 13 px | Cabecera y insignia en 600; la insignia grande, 15 px |
| URL en tabla, unidad de un campo | mono 13 px | |
| Selector de método (`GET`, `HEAD`) | mono 14 px · 600 | |
| Ejes y umbral del gráfico | mono 12 px | La etiqueta de la banda de fallo, 12 px · 600 en la grotesca |
| Cifra destacada de estadísticas | 18 px · 600 | |

Pesos: 400 texto corrido, 500 navegación y selectores, 600 etiquetas, botones y cabeceras, 700 títulos y marca.

### Cuándo va la mono

URLs, milisegundos, códigos HTTP y de causa (`TIMEOUT`), horas y marcas de tiempo, cifras de las fichas y de las estadísticas, el selector de método y los valores de las líneas guía. Las horas relativas («checked 18 s ago», «Down for 16 min»), aunque son números, van en la grotesca: llevan una unidad en texto y se leen como frase.

### Trampas

- **Fuentes estáticas, no la variable.** El WebKit de Playwright en Windows ignoraba el eje de peso de la variable de Schibsted Grotesk y pintaba todo en 400. Se sirven los cuatro `woff2` estáticos.
- **`font-variant-numeric: tabular-nums` solo en la mono y en las celdas numéricas.** Aplicado a todo el cuerpo, ensanchaba los puntos y las comas de Schibsted («down .»). La cabecera de una columna numérica (`th.num`) vuelve a la grotesca.

## Espacios y forma

Escala de espacios:

| Token | Valor | Uso típico |
|---|---|---|
| `--s1` | 4 px | separación mínima entre elementos pegados |
| `--s2` | 8 px | glifo y etiqueta, espacio entre botones |
| `--s3` | 12 px | relleno de celdas y menús |
| `--s4` | 16 px | relleno de avisos, margen bajo títulos |
| `--s5` | 24 px | relleno de paneles, separación en la cabecera |
| `--s6` | 32 px | margen de sección, relleno de diálogo |
| `--s7` | 48 px | relleno de estados vacíos, hueco entre columnas |
| `--s8` | 72 px | margen inferior de la página |

Radios: `--r-sm` **2 px** en controles, insignias, avisos, paneles, fichas y avatar; `--r-md` **4 px** en lo que flota (menús, toast, diálogo). Los círculos (nodo del timeline, indicador de carga) son 50 %.

Contenedor: `--pad-x` **32 px** de margen lateral (20 px hasta 860 px de ancho, 16 px hasta 760 px) y `--maxw` **1200 px** de ancho del contenido; la página se centra con un ancho máximo de `--maxw` más el margen a cada lado.

Medidas de la estructura: barra superior de 56 px; ítem de navegación de 44 px; botón de 36 px y campo de 38 px (44 px los dos en móvil, y 48 px el ítem de navegación del menú móvil). Rejillas de contenido: 7fr/5fr y 4fr/8fr con 48 px de hueco, en una columna hasta 1100 px. Las cinco fichas de resumen van en cinco columnas con 2 px entre ellas, también en móvil.

Reglas, no cajas:

- 2 px de tinta bajo el título de página.
- 1 px de tinta sobre cada título de sección y bajo la cabecera de cada tabla.
- 1 px de `--rule` entre filas. Sin líneas verticales.
- Líneas guía punteadas entre clave y valor (`Interval ..... 60 s`), con borde `1px dotted var(--edge)`: motivo de identidad que se repite en configuración, detalles del incidente y portada de inicio de sesión.

## Movimiento

| Token | Valor | Uso |
|---|---|---|
| `--dur-fast` | 120 ms | hover de filas, botones, ítems de menú, campos |
| `--dur-base` | 180 ms | menús, diálogo, toast, subrayado de la navegación, fichas de filtro, fundido de tema |
| `--dur-page` | 220 ms al entrar, 150 ms al salir | transición de página: solo el contenido, la cabecera no parpadea |
| `--dur-draw` | 900 ms | la línea de latencia se dibuja una vez al entrar en el viewport |
| `--ease-out` | `cubic-bezier(0.2, 0.7, 0.2, 1)` | todo lo que aparece |
| `--ease-in-out` | `cubic-bezier(0.45, 0, 0.2, 1)` | todo lo que sale, y el shimmer |

Otros movimientos, con su valor fijo en la maqueta:

- **Pulso de `Down`:** 2,4 s, en bucle, con `--ease-out`. Un anillo del mismo cuadrado crece de escala 1 a 2 mientras su opacidad baja de 0,45 a 0. Es la única alarma viva y solo la lleva `Down`, porque es el único estado que pide acción inmediata. El estado de incidente `Open` no pulsa.
- **Entrada y salida de página:** entra con un desplazamiento de 8 px hacia arriba y sale con 4 px (150 ms).
- **Menús y diálogo:** entran con un desplazamiento de 4 px. **Toast:** entra con 8 px y sale en 150 ms.
- **Nueva entrada del timeline:** 320 ms, con 10 px de desplazamiento.
- **Gráfico:** la línea se dibuja una sola vez (`--dur-draw`) y las marcas y la banda de fallo aparecen con un fundido de `--dur-base` a los 650 ms.
- **Esqueletos de carga:** un brillo (`--shimmer`) cruza el bloque cada 1,4 s.
- **Indicador de carga de un botón:** giro lineal de 700 ms.
- **Contadores:** el texto relativo se actualiza solo cada 1 s: «checked 18 s ago», «Down for 16 min», «Next check in 41 s». Formato de duraciones: `18 s`, `16 min`, `2 h 5 min`, `4 d`. El elemento es un `<time>` con `datetime` en ISO y la hora absoluta en `title`.

**`prefers-reduced-motion: reduce`:** todas las transiciones y animaciones se reducen a 0,01 ms, el pulso y el shimmer desaparecen, el gráfico aparece ya dibujado, el indicador de carga deja de girar (queda un anillo punteado) y el cambio de tema es instantáneo.

## Glifos de estado

Cada estado tiene su propia forma, de 12×12 (14×14 en la insignia grande y en el timeline), y hereda el color de su texto con `currentColor`. El SVG va siempre `aria-hidden="true"` y `focusable="false"`: el estado lo dice la **etiqueta de texto**, que acompaña siempre al glifo (Up, Degraded, Down, Paused, Pending, Open, Acknowledged, Resolved). Nunca hay un glifo suelto ni una etiqueta de color sin forma.

| Estado | Forma | Color |
|---|---|---|
| Monitor `Up` | círculo lleno | `--up` |
| Monitor `Degraded` | triángulo | `--deg` |
| Monitor `Down` | cuadrado redondeado, con el pulso | `--down` |
| Monitor `Paused` | dos barras | `--paused` |
| Monitor `Pending` | círculo de trazo discontinuo | `--pending` |
| Incidente `Open` | cuadrado redondeado (sin pulso) | `--down` |
| Incidente `Acknowledged` | medio círculo sobre un anillo | `--deg` |
| Incidente `Resolved` | marca de verificación | `--up` |

SVG de cada forma (el cuerpo va dentro de `<svg class="sg" viewBox="0 0 12 12" aria-hidden="true" focusable="false">`):

```html
<!-- up -->
<circle cx="6" cy="6" r="4.6" fill="currentColor"/>
<!-- degraded -->
<path d="M6 1 11.4 10.6H.6z" fill="currentColor"/>
<!-- down: el primer rect es el anillo del pulso (clase "pulse"), el segundo es la forma fija -->
<rect class="pulse" x="1.6" y="1.6" width="8.8" height="8.8" rx="1" fill="currentColor"/>
<rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1" fill="currentColor"/>
<!-- paused -->
<rect x="2" y="1.6" width="2.8" height="8.8" fill="currentColor"/>
<rect x="7.2" y="1.6" width="2.8" height="8.8" fill="currentColor"/>
<!-- pending -->
<circle cx="6" cy="6" r="4.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-dasharray="2.3 1.7"/>
<!-- open -->
<rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1" fill="currentColor"/>
<!-- acknowledged -->
<circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"/>
<path d="M6 1.8a4.2 4.2 0 0 0 0 8.4z" fill="currentColor"/>
<!-- resolved -->
<path d="M1.8 6.4 4.8 9.3 10.4 2.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"/>
```

Estilo del pulso, la única parte animada del glifo:

```css
.sg { width: 12px; height: 12px; flex: none; overflow: visible; }
.sg .pulse { transform-box: fill-box; transform-origin: center; animation: pulse 2.4s var(--ease-out) infinite; }
@keyframes pulse { 0% { transform: scale(1); opacity: 0.45; } 70%, 100% { transform: scale(2); opacity: 0; } }
```

Etiqueta e insignia: glifo y palabra juntos, con la palabra en el color del estado (`.state`, `gap: --s2`, peso 600). La insignia (`.badge`) pone la etiqueta sobre el tono del estado (`--up-bg`, `--deg-bg`, `--down-bg`, `--paused-bg`, `--pending-bg`), con radio `--r-sm`, 13 px y peso 600; la grande sube a 15 px y glifo de 14 px. `Open` usa el tono de `Down`, `Acknowledged` el de `Degraded` y `Resolved` el de `Up`.

```html
<span class="state st-down"><svg class="sg" aria-hidden="true" focusable="false">…</svg><span>Down</span></span>
<span class="badge st-acknowledged"><svg class="sg" aria-hidden="true" focusable="false">…</svg><span>Acknowledged</span></span>
```

Los mismos glifos se reutilizan en el toast (`Resolved` para éxito, `Down` para error, `Acknowledged` para información), en los errores de formulario y en los avisos. En el gráfico, las marcas de fallo y las degradadas llevan el color de su estado y se explican en la leyenda con su glifo.

## Foco, accesibilidad y tema

### Foco

Anillo de **tinta de 2 px con 2 px de separación** (`outline: 2px solid var(--ink); outline-offset: 2px`) en todo `:focus-visible`: se ve sobre papel, sobre los tonos y sobre los botones de tinta. Casos particulares:

- Ficha de resumen: el anillo va dentro (`outline-offset: -4px`) y, con la ficha activa (fondo de tinta), cambia a `--paper`.
- Ítem de menú: anillo dentro (`-2px`) y fondo `--paper-2`.
- Fila de tabla con foco dentro: fondo `--paper-2` y anillo dentro. El enlace del nombre no dibuja el suyo; la fila lo muestra.
- Campo de texto: además del anillo, el borde pasa a `--ink`.
- Selector segmentado: el anillo rodea la etiqueta del radio con foco.
- El enlace «saltar al contenido» (`skip-link`) aparece al recibir foco.

Orden de Tab del shell: saltar al contenido, marca, organización, proyecto, usuario, navegación, acción de la página y contenido.

### Accesibilidad

- Mínimo 4,5 de contraste en texto y 3 en componentes (ver [contrastes](#contrastes-medidos)).
- Un error de campo no se señala solo con color: borde de 2 px en `--down`, glifo de `Down` y mensaje de texto asociado con `aria-describedby`.
- Objetivos táctiles de 44 px en móvil (botones, campos, selectores, ítems de navegación).
- Los menús son `menu` con `menuitem` y el selector de tema, `menuitemradio`: se operan con teclado y devuelven el foco al botón al cerrar con Esc.
- El toast vive en una región `role="status"` con `aria-live="polite"`.
- Los controles de ordenación usan `aria-sort` en la cabecera.

### Tema

Un solo juego de tokens con dos valores, sin reglas duplicadas por tema:

- `:root` declara `color-scheme: light dark`, así que el tema sigue `prefers-color-scheme`. `[data-theme="light"]` y `[data-theme="dark"]`, en `html` o en cualquier contenedor, fuerzan el suyo (`color-scheme: light` o `dark`). Cada token es `light-dark(claro, oscuro)`.
- El usuario elige entre **System**, **Light** y **Dark** (grupo «Theme» del menú de usuario, `menuitemradio`). La elección se guarda en `localStorage` bajo la clave `ow-theme` con el valor `light` o `dark`. **System borra la clave.** Es lo único que la interfaz guarda en el navegador.
- **Sin parpadeo.** Un script externo, `theme-init.js`, se carga **síncrono** en `<head>`, antes del CSS (sin `defer` ni `async`), y pone `data-theme` en `html` antes del primer pintado. `<meta name="color-scheme" content="light dark">` evita el fondo blanco inicial. Debe ser un fichero externo: la CSP de la interfaz es `script-src 'self'`, sin `unsafe-inline`. Si `localStorage` no está disponible, cae en System.
- **Transición.** Al cambiar de tema, `html` recibe la clase `theming` durante 260 ms y todo el árbol hace un fundido de `--dur-base` solo en color, fondo, borde, relleno y trazo. Con `prefers-reduced-motion: reduce` la clase no se añade y el cambio es instantáneo.

Referencia de `theme-init.js`:

```js
/* Loaded synchronously in <head>, before the first paint, so there is no flash of the wrong theme.
   "system" means no attribute: color-scheme follows prefers-color-scheme. */
(function () {
  "use strict";
  var KEY = "ow-theme";
  function read() {
    try {
      var v = localStorage.getItem(KEY);
      return v === "light" || v === "dark" ? v : "system";
    } catch (e) {
      return "system";
    }
  }
  function apply(choice) {
    var root = document.documentElement;
    if (choice === "light" || choice === "dark") root.setAttribute("data-theme", choice);
    else root.removeAttribute("data-theme");
  }
  apply(read());
  window.OWTheme = {
    get: read,
    set: function (choice) {
      try {
        if (choice === "system") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, choice);
      } catch (e) { /* storage blocked: the choice lasts until the page closes */ }
      var root = document.documentElement;
      var calm = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (calm) root.classList.add("theming");
      apply(choice);
      if (calm) setTimeout(function () { root.classList.remove("theming"); }, 260);
    },
  };
})();
```

CSS de la transición:

```css
html.theming, html.theming *, html.theming *::before, html.theming *::after {
  transition: background-color var(--dur-base) var(--ease-out), color var(--dur-base) var(--ease-out),
    border-color var(--dur-base) var(--ease-out), fill var(--dur-base) var(--ease-out), stroke var(--dur-base) var(--ease-out) !important;
}
@media (prefers-reduced-motion: reduce) { html.theming, html.theming * { transition: none !important; } }
```

Cuidado con la CSP (`style-src 'self' 'nonce-<n>'`): una hoja de estilos externa y los estilos del build de Angular valen, pero un atributo `style="..."` estático en una plantilla no. Las maquetas usan atributos `style` en línea en algunos sitios (hoja de componentes, toast); la implementación no puede copiarlos tal cual.

### Qué no se comprobó

- Una captura con `prefers-reduced-motion` activo (solo se comprobó que el fundido de tema no se activa).
- El modo de colores forzados de Windows.
- `::backdrop` del diálogo con `--scrim` en WebKit (sí se comprobó en Chromium).
- Safari real: las capturas móviles son el WebKit de Playwright con el dispositivo iPhone 15.

## CSS de referencia: tokens

Este es el bloque `:root` de la maqueta, con el claro de `--shimmer` corregido. Es una referencia de diseño: la versión válida será la de `frontend/` cuando exista (F1).

```css
:root {
  /* One set of tokens, two values: light-dark(light, dark). The theme comes from color-scheme:
     the system by default, or html[data-theme] when the user picks Light or Dark. */
  color-scheme: light dark;

  /* paper tones: page, tonal panel, deeper tonal panel, lifted surface */
  --paper: light-dark(#f5f0e6, #1b1915);
  --paper-2: light-dark(#ece5d6, #24211c);
  --paper-3: light-dark(#e2d9c6, #2f2b25);
  --surface: light-dark(#fbf9f4, #2a2620);
  /* ink */
  --ink: light-dark(#1c1a16, #f0eadd);
  --ink-2: light-dark(#4a463d, #c9c2b3);
  --ink-3: light-dark(#645f53, #a39c8c);
  --rule: light-dark(#d3cab6, #3b362f);
  --edge: light-dark(#837d6b, #7f7969);
  --disabled: light-dark(#7a756a, #7c7566);
  --ink-hover: light-dark(#3a362d, #d8d1c2);
  --ink-press: light-dark(#000000, #bdb6a6);
  /* states: text color and its tone */
  --up: light-dark(#1c6b3a, #7bd196);       --up-bg: light-dark(#dde9d8, #1f3426);
  --deg: light-dark(#855000, #e3ae52);      --deg-bg: light-dark(#f0e0b8, #3a2d12);
  --down: light-dark(#b0241a, #ff8f82);     --down-bg: light-dark(#f1d7cf, #3f201b);
  --paused: light-dark(#58554c, #b9b3a5);   --paused-bg: light-dark(#e2ded3, #2f2d28);
  --pending: light-dark(#40506e, #93a9d3);  --pending-bg: light-dark(#dce1ea, #232c3c);
  --on-down: light-dark(#5b1710, #ffd9d3);
  --down-strong: light-dark(#8f1c14, #ffb0a6);
  /* elevation and overlays */
  --sh: light-dark(rgb(28 26 22 / 0.18), rgb(0 0 0 / 0.55));
  --sh-line: light-dark(rgb(28 26 22 / 0.2), rgb(0 0 0 / 0.7));
  --scrim: light-dark(rgb(28 26 22 / 0.5), rgb(0 0 0 / 0.62));
  --shimmer: light-dark(rgb(251 249 244 / 0.6), rgb(240 234 221 / 0.07));

  --font-ui: "Schibsted Grotesk", "Segoe UI Variable Text", sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;

  --r-sm: 2px;
  --r-md: 4px;

  /* spacing scale */
  --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --s5: 24px; --s6: 32px; --s7: 48px; --s8: 72px;

  /* motion */
  --dur-fast: 120ms;
  --dur-base: 180ms;
  --dur-page: 220ms;
  --dur-draw: 900ms;
  --ease-out: cubic-bezier(0.2, 0.7, 0.2, 1);
  --ease-in-out: cubic-bezier(0.45, 0, 0.2, 1);

  --pad-x: 32px;
  --maxw: 1200px;
}

[data-theme="light"] { color-scheme: light; }
[data-theme="dark"] { color-scheme: dark; }
```

El valor de cada tema vive siempre en `:root`, aunque un token solo lo lea un componente (por ejemplo `--scrim`, del diálogo): nunca suelto en el componente.

## Razones de diseño

- **Cabecera tonal y página en papel:** el shell se agrupa por tono, sin líneas.
- **Regla de 2 px bajo el título de página y de 1 px sobre cada sección:** el motivo del «informe»; lo único con filo además de las filas de tabla.
- **Líneas guía punteadas entre clave y valor:** motivo de identidad, se repite en configuración, detalles del incidente y portada del inicio de sesión.
- **Resumen por estado como fichas filtrables, no tarjetas:** son el filtro real de la lista, y la que está activa se invierte a tinta.
- **Aviso de incidente en tono rojo, sin franja lateral:** la franja no llevaría información.
- **Gráfico de línea de tinta de 1,25 px:** los fallos van en el color de su estado (banda tonal y marcas en la base) y el umbral degradado, punteado. Su título dice qué responde: «Response time, last 200 checks».
- **Estadísticas como tabla de ventanas (24h, 7d, 30d) en columnas:** es lo que la API da por ventana.
- **Toast y menús con sombra:** son lo único que flota sobre el contenido.
- **Sin tarjetas, sin degradados, sin glass, sin emoji.** Radio de 2 px en controles y de 4 px en superficies flotantes.
- **Un tono cálido también en oscuro:** el fondo responde al papel y la tinta pasa a crema, no a blanco.
- **El rojo de `Down` es el único acento,** también en oscuro.

## Patrones móviles

Cortes de la maqueta: 1100 px (rejillas a una columna), 860 px (margen lateral de 20 px y portada de inicio de sesión apilada) y 760 px (diseño móvil). Referencia: iPhone 15, 393 px de ancho, sin desborde horizontal en ninguna pantalla.

- **Tablas apiladas.** Bajo 760 px la lista de monitores deja de ser tabla: cada fila es un bloque con el estado y el tiempo en estado arriba, el nombre, la URL y, debajo, método, respuesta, HTTP y hora del último check. La cabecera se oculta de forma accesible.
- **Checks recientes de 10 en 10.** En móvil se muestran 10 al entrar y un botón «Show 10 more» añade otros 10 (en escritorio son 25 y «Show 25 more»). Cada fila es de una sola línea: hora, estado y motivo, o el tiempo de respuesta si no falló. El HTTP y el detalle quedan solo en escritorio.
- **Selector de ventana de estadísticas.** En móvil, un selector de radios 24h · 7d · 30d (operable con teclado) muestra una ventana a la vez; en escritorio sigue la tabla de tres columnas.
- **Cortes de URL.** La URL se parte solo tras `/` o `.` (con `<wbr>`). El cuerpo usa `overflow-wrap: anywhere` para no desbordar, y lo anulan (`overflow-wrap: normal`) la mono de URL, motivos y etiquetas, que además no se parte (`white-space: nowrap` en la etiqueta). Si no, las palabras se partían por la mitad.
- **Navegación.** La navegación se pliega bajo un botón de menú; los selectores de organización y de proyecto ocupan una fila propia.
- **Fichas de resumen.** Siguen en cinco columnas, con el glifo sobre la etiqueta y cifra de 26 px.
- Altura de las capturas móviles: `monitor` mide 2 632 px y `overview` 1 519 px.

## Capturas de referencia

Cada pantalla, en claro (izquierda) y oscuro (derecha). Las de escritorio miden 1440 px de ancho a doble densidad; las móviles, 393 px a triple densidad (WebKit, iPhone 15). Pulsa una imagen para verla a tamaño completo.

| Pantalla | Claro | Oscuro |
|---|---|---|
| **Monitors:** lista con aviso de incidente, fichas de resumen por estado (filtro), búsqueda y tabla | [![Lista de monitores, claro](references/overview.png)](references/overview.png) | [![Lista de monitores, oscuro](references/overview-dark.png)](references/overview-dark.png) |
| **Monitor:** detalle de Payments API, con gráfico de latencia, estadísticas por ventana, checks recientes y configuración | [![Detalle de monitor, claro](references/monitor.png)](references/monitor.png) | [![Detalle de monitor, oscuro](references/monitor-dark.png)](references/monitor-dark.png) |
| **Incident:** cabecera, timeline, nota y acción, y detalles con líneas guía | [![Incidente, claro](references/incident.png)](references/incident.png) | [![Incidente, oscuro](references/incident-dark.png)](references/incident-dark.png) |
| **New monitor:** formulario de alta (el mismo sirve para editar), con un `422` de la API: el aviso de Problem Details con su `code` y el request ID para copiar, y el campo URL marcado | [![Alta de monitor, claro](references/new-monitor.png)](references/new-monitor.png) | [![Alta de monitor, oscuro](references/new-monitor-dark.png)](references/new-monitor-dark.png) |
| **Sign in:** columna tonal con líneas guía y formulario | [![Inicio de sesión, claro](references/sign-in.png)](references/sign-in.png) | [![Inicio de sesión, oscuro](references/sign-in-dark.png)](references/sign-in-dark.png) |
| **Monitors en móvil** (iPhone 15) | [![Lista de monitores en móvil, claro](references/overview-iphone.png)](references/overview-iphone.png) | [![Lista de monitores en móvil, oscuro](references/overview-iphone-dark.png)](references/overview-iphone-dark.png) |
| **Monitor en móvil** (iPhone 15) | [![Detalle de monitor en móvil, claro](references/monitor-iphone.png)](references/monitor-iphone.png) | [![Detalle de monitor en móvil, oscuro](references/monitor-iphone-dark.png)](references/monitor-iphone-dark.png) |

Hoja de componentes (`parts`): una página muy larga (13 110 px) con color, contrastes medidos en vivo, tipografía, tokens de movimiento, botones, insignias, campos, filas, navegación, menús, toast, aviso y estados de vacío, error y carga. Se enlaza en vez de incrustarse: [claro](references/parts.png) · [oscuro](references/parts-dark.png).

## Qué no tiene maqueta

La lista de incidentes, los canales de notificación, los miembros, el audit log, el registro, el reset de contraseña y cualquier otra pantalla del plan que no aparezca arriba (el perfil, por ejemplo) no tienen maqueta. Se arman con las piezas de la dirección A (tokens, tablas, fichas, insignias, avisos, formularios, diálogo, toast, estados vacío, de error y de carga) y no con una maqueta nueva. Cada fase que construya una de esas pantallas enseña antes del merge una galería de capturas, en claro y oscuro, para comprobar que respeta este sistema.

Otros huecos de las maquetas:

- El detalle de un monitor solo existe para Payments API.
- La edición de las cabeceras de un monitor existente: el valor es de solo escritura, así que el campo pide uno nuevo (la API reemplaza la lista entera si llega `headers`).
- Una captura con movimiento reducido y los colores forzados (ver [qué no se comprobó](#qué-no-se-comprobó)).
