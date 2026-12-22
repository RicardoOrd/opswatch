# Una «aplicación» falsa y ligera para probar el despliegue (deploy/test/checks/deploy.sh): sirve la readiness y
# /actuator/info en el 8081 y una página en el 8080, como la de verdad, con la versión que se le pida. Va sobre la imagen de
# Caddy que ya usa deploy/caddy/compose.yml (trae wget, que es lo que usan el healthcheck de Compose y deploy.sh).
#
#   docker build --build-arg FAKE_VERSION=1.0.1 [--build-arg FAKE_MODE=ok|crash|unready] [--build-arg FAKE_DELAY=<s>] deploy/test/fake-app
#
# FAKE_MODE: `ok` responde bien; `crash` escribe una línea en su registro y sale con 1; `unready` arranca pero su readiness
# da 503. FAKE_DELAY son los segundos que tarda en empezar a escuchar. Cada combinación es otra imagen, con su digest.
#
# Fijada por el digest del índice multiplataforma, el mismo de deploy/caddy/compose.yml. Dependabot la actualiza
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

ARG FAKE_VERSION=1.0.0
ARG FAKE_MODE=ok
ARG FAKE_DELAY=0

ENV FAKE_VERSION=${FAKE_VERSION} FAKE_MODE=${FAKE_MODE} FAKE_DELAY=${FAKE_DELAY}

COPY Caddyfile /etc/fake-app/Caddyfile
COPY entrypoint.sh /usr/local/bin/fake-app
# El modo del fichero depende de cómo se haya sacado del repositorio
RUN chmod 0755 /usr/local/bin/fake-app

ENTRYPOINT ["/usr/local/bin/fake-app"]
