# Avisos por email: guía para quien los recibe y para quien los opera

Un canal `EMAIL` manda un email por cada incidente que se abre o se resuelve en los proyectos que cubre, y uno por cada prueba del canal. Esta guía explica qué recibe cada destinatario, quién es entregable y cómo se da de baja (OW-046 y OW-049). Los endpoints están en el [catálogo](endpoints-v1.md#canales-de-notificación-notification).

## Qué recibe un destinatario

| Email | Cuándo | Contenido |
|---|---|---|
| **Confirmación** | Al añadir la dirección a un canal, y con `resend` | Nombra la organización y el canal, y trae el token `oct_…` para confirmar. Una petición por dirección y organización cada 24 h |
| **Aviso** | Cada incidente abierto o resuelto | El monitor, la causa y el id del incidente, sin enlaces de seguimiento |
| **Prueba** | `POST …/test` | Un texto fijo que dice que el canal funciona |

Los tres llevan el mismo pie de baja. Cada aviso y cada prueba sale como **un mensaje por destinatario**, en una sola conexión SMTP y con una única dirección en `To`: nadie ve las direcciones de los demás, y cada pie lleva el token de su destinatario. Sin `Cc` ni `Bcc`.

Una entrega es `SENT` si sale al menos un mensaje. Los fallos de los demás se registran con el número y el id de la entrega, nunca con la dirección, y no se reintentan. Si no sale ninguno, falla con el motivo del primero y se reintenta, a todos, según la política de siempre.

## Quién recibe

Una dirección es **entregable** si cumple las tres:

1. Tiene fila de confirmación en la organización. Un miembro de un canal anterior a OW-046 que nunca pasó por `resend` o `PATCH` no la tiene, y no recibe hasta entonces.
2. No está dada de baja (`OPTED_OUT`).
3. Está confirmada, o es de un miembro de la organización con la cuenta activa y el email verificado.

El worker lo comprueba justo antes de enviar. Si no queda ningún entregable, la entrega acaba `FAILED` con `no confirmed recipients`, sin reintentos. `confirmed` y `optedOut` en la respuesta del canal dicen cómo está cada dirección. Detalle: [modelo de dominio](../architecture/domain-model.md#recipientconfirmation).

## Darse de baja

Cada email lleva, en el pie, un token `ous_…` y cómo usarlo. Con él, la persona se da de baja sin cuenta ni contraseña.

**Por la API:**

```bash
curl -X POST https://api.example.com/api/v1/notification-recipients/unsubscribe \
  -H 'Content-Type: application/json' -d '{"token": "ous_…"}'
# 204
```

**Con el enlace.** Si `opswatch.web.base-url` está puesta, el pie enlaza a `<base-url>/notification-recipients/unsubscribe#token=ous_…`, con el token en el fragmento: no llega a ningún servidor, ni a los logs de acceso ni al `Referer`. La página del cliente web ofrece las dos acciones, darse de baja y deshacerla. Hoy no hay cliente web: sin él, la vía es la API. Sin `base-url`, el pie solo explica la API.

**Deshacerla** con el mismo token, o con el mismo enlace:

```bash
curl -X POST https://api.example.com/api/v1/notification-recipients/resubscribe \
  -H 'Content-Type: application/json' -d '{"token": "ous_…"}'
# 204
```

Los dos son idempotentes. `resubscribe` solo cambia algo en una dirección que estaba dada de baja: con otra, responde `204` y no hace nada, así que el token de baja no sirve como confirmación de una dirección que nunca se dio de baja.

### Qué hace la baja

- **Corta todo lo de esa organización hacia esa dirección:** avisos, pruebas y también las peticiones de confirmación. Gana a la pertenencia: un miembro verificado dado de baja no recibe.
- **Otras organizaciones no se ven afectadas.** La confirmación es por organización y dirección, y la misma dirección en otra organización tiene la suya.
- **Aguanta quitar y volver a añadir la dirección.** Las bajas no se purgan: se guardan hasta que se borra la organización, como una lista de supresión. Si se borraran, quitar la dirección de un canal y volver a añadirla reabriría los envíos ([retención](../database/data-retention.md)).
- **Mata una confirmación en curso:** el `oct_` de un email anterior deja de servir.
- **Deshacerla deja la dirección `CONFIRMED`,** aunque fuera de un miembro. Es la propia persona, con un token que solo llega a su buzón: equivale a confirmar. Si el miembro sale después de la organización, sigue recibiendo, como cualquier dirección confirmada.

## Las cabeceras de RFC 8058

Con `opswatch.api.base-url` puesta, los avisos, las pruebas **y el email de confirmación** llevan:

```text
List-Unsubscribe: <https://api.example.com/api/v1/notification-recipients/one-click-unsubscribe?token=ouc_…>
List-Unsubscribe-Post: List-Unsubscribe=One-Click
```

Con ellas, los clientes que implementan el RFC muestran su propio botón «Darse de baja». Al pulsarlo, el proveedor hace un `POST` a esa URL con `List-Unsubscribe=One-Click` en el cuerpo (`application/x-www-form-urlencoded`), sin que la persona vea nada. Sin la propiedad, los emails no llevan estas cabeceras y el pie sigue funcionando. En `staging` y `production` tiene que ser `https://`, como exige el RFC; en `local` es `http://localhost:8080`, para ver las cabeceras en Mailpit.

Un `GET` a esa URL da `405`: un antivirus o una vista previa que la abre no da de baja a nadie.

### `ous_` y `ouc_`

| | `ous_` | `ouc_` |
|---|---|---|
| Dónde va | En el pie de cada email, y en el fragmento del enlace | En la URL de `List-Unsubscribe` |
| Qué hace | Darse de baja y deshacerla | **Solo** darse de baja |
| Por qué | Ningún servidor lo ve | Viaja en la URL y queda en logs de proveedores y proxies. Si también deshiciera la baja, quien lo leyera ahí podría volver a suscribir a la persona |

Los dos se derivan del id de la confirmación con un HMAC y la clave de huellas, cada uno con su propósito. No se guardan, no caducan y no sirven como `oct_` (confirmar) ni al revés. Si la confirmación desaparece, dan `400 invalid-token`. Amenaza: [T-35](../security/threat-model.md).

## Para quien opera el correo

- **El relé SMTP debe firmar con DKIM `List-Unsubscribe` y `List-Unsubscribe-Post`.** Los proveedores solo respetan estas cabeceras si van firmadas; si no, ignoran el botón, y la baja queda en el pie. Hay que incluirlas en la lista de cabeceras firmadas (`h=`) del relé. Detalle de la configuración de correo: [entornos](../devops/environments.md#correo).
- `opswatch.api.base-url` es la URL pública de la **API**, no la del cliente web: son distintas (`opswatch.web.base-url`). Los límites por IP y el resto de propiedades: [entornos](../devops/environments.md#destinatarios-de-email).
- Los eventos de la baja están en [observabilidad](../devops/observability.md#eventos-de-seguridad); nunca llevan la dirección ni el token.
