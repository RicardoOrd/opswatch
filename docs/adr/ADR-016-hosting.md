# ADR-016: Hosting en una VM ARM compartida con otros servicios

- **Estado:** Aceptado
- **Fecha:** 2026-12-28
- **Decidido por:** Ricardo
- **Relacionado:** [Plan del servidor compartido](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md) · [ADR-015](ADR-015-deployment.md) · [Docker](../devops/docker.md#producción) · [Runbook](../devops/runbook.md#2-alta-del-servidor) · [Protección SSRF](../security/ssrf-protection.md#capa-6-red-infraestructura) · [Threat model](../security/threat-model.md) · [Registro de riesgos](../roadmap/risk-register.md) (R-24)

## 1. ¿Qué problema existe?

El [ADR-015](ADR-015-deployment.md) dejó el hosting fuera: decidía cómo se despliega, no dónde. El paquete de `deploy/` se escribió para un servidor propio de 4 GB con staging y producción, con su Caddy en los puertos 80 y 443 y Docker a su servicio.

Ricardo ya tiene una VM ARM, con capacidad de sobra, donde corren otros servicios. Decidió el 2026-12-28 desplegar OpsWatch ahí. Eso cambia tres cosas:

- Los puertos 80 y 443 y el Caddy ya son de la VM: OpsWatch no puede traer los suyos.
- Docker, `/usr/local/bin` y la red del servidor son de todos. Un fallo del paquete no puede tumbar a los demás.
- La cuenta que aloja la VM es una sola. Si llega una queja por abuso, llega a la cuenta que también aloja a los demás.

## 2. ¿Cuáles son los requisitos?

- **OpsWatch no puede tumbar a los demás servicios.** Manda sobre el resto.
- Coste bajo y operación por una sola persona.
- La imagen arranca en ARM sin tocar nada, y sigue arrancando en un servidor x86 por si hay que irse.
- Un solo modo de despliegue: el mismo paquete vale en un servidor dedicado y en uno compartido.
- Todo lo que se pueda se prueba en un runner de GitHub antes de tocar el servidor.
- La aplicación hace peticiones a las URL que pone cualquier persona registrada: el riesgo de abuso existe sea cual sea el hosting.

## 3. ¿Qué alternativas tenemos?

- **H1.** **La VM ARM que ya existe, compartida** con los demás servicios.
- **H2.** **Dividirla**: partir la VM en dos máquinas y dejar una para OpsWatch.
- **H3.** **Contratar un servidor propio**, de pago, para OpsWatch.

## 4 y 5. Ventajas y desventajas

| Opción | Ventajas | Desventajas |
|---|---|---|
| **H1 VM compartida** | Coste cero. Capacidad de sobra. Sin migrar nada | La cuenta que responde por el abuso es la de todos. Un error del paquete puede afectar a los demás: hay que evitarlo con controles y probarlos. Nada de Docker, Caddy, firewall ni red es solo de OpsWatch |
| H2 Dividirla | Aislamiento de procesos, de memoria y de disco entre OpsWatch y el resto | Rehacer una VM que ya funciona, con riesgo para lo que corre. La cuenta sigue siendo la misma, así que no quita el riesgo de abuso. Cada mitad tiene menos recursos |
| H3 Servidor propio | Aislamiento total, también de la cuenta si es otra | Coste mensual. Una máquina más que mantener. Para una V1 sin usuarios de pago, no hay un problema medido que lo justifique |

## 6. ¿Qué elegimos?

**H1.** OpsWatch se despliega en la VM ARM que ya existe, compartida. El paquete de `deploy/` pasa a suponer siempre un servidor compartido ([plan](../../PLAN_SERVIDOR-COMPARTIDO_2026-12-28.md)):

- **El TLS lo pone el Caddy del servidor.** OpsWatch aporta un fichero (`/etc/caddy/opswatch.caddy`) con sus dos sitios y la VM solo gana una línea `import`. El contenedor de Caddy de OpsWatch desaparece y ningún contenedor publica puertos.
- **Arranque por systemd.** Los contenedores llevan `restart: "no"`. Los levanta un vigilante (`supervise.sh`, un timer por entorno) después de comprobar el firewall de salida.
- **El firewall ya no es requisito de Docker.** Si falla, Docker arranca igual y lo que se queda parado es OpsWatch.
- **Herramientas propias** (`age` y `rclone`) en `/opt/opswatch/tools`, nunca en `/usr/local/bin`.
- **Topes** de CPU, procesos y memoria por contenedor, y `oom_score_adj` positivo: si falta memoria, el kernel mata antes a OpsWatch.
- **La imagen es un índice** de `linux/amd64` y `linux/arm64`.
- **Lo que ningún script de OpsWatch hace**: reiniciar o parar Docker o Caddy, escribir en `/usr/local/bin`, cambiar la configuración global de `sshd` ni borrar imágenes, volúmenes o redes que no sean suyos.

**El registro se publica cerrado** (OW-061): se abre con un `UPDATE` cuando haga falta.

**Queda fuera, a propósito:** separar la IP de salida de OpsWatch de la de los demás servicios. Protegería la reputación de la IP, no la cuenta, y obliga a cambiar la red del servidor.

## 7. ¿Por qué?

- **Coste y capacidad.** Es la opción sin coste y con recursos de sobra, para una V1 sin usuarios de pago. Dividir o contratar solo resuelven un aislamiento que los controles técnicos ya dan en lo que importa (que un fallo del paquete no se lleve a los demás).
- **Un solo modo.** Mantener un modo dedicado y otro compartido es probar dos. El compartido vale igual en un servidor propio, y es la restricción más dura.
- **La regla manda sobre el diseño.** Las cuatro cosas del paquete original que rompían esa regla (el Caddy en el 80 y el 443, el firewall como requisito de Docker, `age` y `rclone` en `/usr/local/bin` y los recursos sin tope) cambian; ver [ADR-015](ADR-015-deployment.md#actualización-2026-12-28-ow-063).
- **Dividir no quita el riesgo que más importa.** El riesgo de abuso es de la cuenta, y las dos mitades seguirían en ella.

## 8. ¿Qué costo o complejidad introduce?

- **Riesgo aceptado: compartir servidor es compartir la cuenta que responde por el abuso.** OpsWatch hace peticiones a las URL de cualquier persona registrada, y una queja por abuso llega a la cuenta que aloja también a los demás servicios. Los controles técnicos no lo quitan. Se reduce con:
  - el **registro cerrado** al publicar: solo entra quien Ricardo deja entrar (OW-061);
  - las **cuentas suspendibles** (OW-061): deshabilitar una cuenta pausa sus monitores en menos de un minuto ([runbook 7.8](../devops/runbook.md#78-queja-por-abuso));
  - **`supervise.sh stop <entorno>`**: para solo OpsWatch, deja una marca y ni el vigilante ni un despliegue lo levantan.

  El riesgo residual es que la cuenta sigue siendo una ([R-24](../roadmap/risk-register.md)).
- **La IP de salida es la de todos.** Un destino que bloquee la IP de OpsWatch bloquea también a los demás servicios.
- **Un servidor ya en marcha que no se puede reiniciar sin cuidado.** El alta no reinicia Docker, Caddy ni el servidor, y el paso que recarga Caddy y el que aplica el firewall se hacen con el visto bueno de Ricardo, fuera del horario de uso. Lo que pasa en un reinicio se prueba en un runner.
- **Una caída de la aplicación tarda hasta un minuto en recuperarse**, porque la levanta el vigilante y no Docker.
- **Una imagen anterior a OW-062 no arranca en ARM**: en este servidor no se puede volver a la v0.5.0.
- **Memoria y CPU compartidas.** Con los topes, el peor caso es que OpsWatch se quede sin memoria y lo mate el kernel; los demás no deberían notarlo.
- **Un proceso del propio servidor puede hacerse pasar por el Caddy** ([threat model](../security/threat-model.md#56-configuración-secretos-y-host-tb6), T-58): el proxy de confianza es el gateway de cada red `edge`.

## 9. ¿Cómo comprobaremos que funciona?

- `deploy-check` corre la pila en `ubuntu-22.04-arm` (la arquitectura y el sistema del servidor) y en `ubuntu-latest`, detrás de un Caddy instalado en el sistema y con un servicio vecino. Los checks nuevos prueban la regla que manda ([CI/CD](../devops/ci-cd.md#deploy-check)):
  - `neighbour.sh`: con un firewall roto, Docker reiniciado, un sitio de Caddy no válido, un `stop` y la retirada completa de OpsWatch, el vecino sigue respondiendo y lo que hay en `/usr/local/bin` no cambia;
  - `supervise.sh`: caída de la aplicación, reinicio de Docker, marca de parado, despliegue en curso y firewall que no se puede aplicar;
  - `limits.sh`: los topes están puestos y tras tres despliegues quedan dos imágenes;
  - `proxy.sh`: staging sin clave en el servidor no se abre.
- Cada control también en rojo: se quita y su prueba tiene que fallar.
- **En el servidor real (OW-060): sin probar.** Los vecinos responden igual antes y después de cada paso del alta, con una foto previa de lo que corre.

## 10. ¿Qué tendría que pasar para reconsiderarla?

Se reabre a H2 o H3 si ocurre **cualquiera** de estas:

- **Una queja por abuso llega a la cuenta** (del proveedor o de un destino), una sola vez: el riesgo aceptado se materializó.
- **Se abre el registro al público.** Con el registro cerrado el riesgo es pequeño; abierto, deja de serlo.
- **Los topes de CPU o de memoria se quedan cortos de forma sostenida**: OpsWatch supera a diario el 80 % de su tope durante una semana, o el kernel mata la aplicación (`OOMKilled`) más de una vez al mes.
- **Un vecino se ve afectado por OpsWatch** (CPU, memoria, disco, red o un reinicio), una sola vez.
- **Aparecen usuarios de pago** o una disponibilidad exigida que un servidor compartido no da.
- **Se necesita separar la IP de salida** (un destino que bloquea la IP, o una reputación que cuidar).
