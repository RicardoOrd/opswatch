# syntax=docker/dockerfile:1
# Imagen de la aplicación (docs/devops/docker.md). Imágenes base fijadas por digest; Dependabot las actualiza.

# ---------- build ----------
# glibc y no Alpine: el Node oficial que descarga frontend-maven-plugin no corre en musl. La etapa de ejecución sigue en Alpine
FROM eclipse-temurin:25-jdk@sha256:a3004be8af9de358fb952d3535a3c3475d16d32430b9dff29f91a6fb8f9c8677 AS build
# El Node 26 del plugin enlaza libatomic, que la imagen de Temurin no trae: sin ella, npm ci sale con 127
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace

# Primero las dependencias: esta capa se cachea mientras el pom no cambie
COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN --mount=type=cache,target=/root/.m2 ./mvnw -B -q dependency:go-offline

COPY frontend/ frontend/
COPY src/main/ src/main/
# Los tests y las comprobaciones del frontend (api:check, lint, test) corren en el job build de CI; aquí solo se compila y
# se empaqueta, y el build de Angular escribe en target/classes/static. api:check necesitaría docs/api/openapi.json, que
# no entra en el contexto
RUN --mount=type=cache,target=/root/.m2 --mount=type=cache,target=/root/.npm \
    ./mvnw -B -q package -Dmaven.test.skip=true

# Capas de Spring Boot: un cambio de código solo invalida la capa application
RUN java -Djarmode=tools -jar target/opswatch.jar extract --layers --destination target/extracted

# ---------- runtime ----------
FROM eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89 AS runtime

# Los paquetes de Alpine se corrigen antes que la imagen de Temurin: sin esto, Trivy falla durante los días en que la
# imagen fijada lleva paquetes con CVEs ya corregidas en Alpine. La imagen depende del día en que se construye
RUN apk upgrade --no-cache

RUN addgroup -S -g 10001 opswatch && adduser -S -u 10001 -G opswatch -H -s /sbin/nologin opswatch

WORKDIR /app
# Los ficheros pertenecen a root: el proceso (UID 10001) puede leerlos pero no modificarlos
COPY --from=build /workspace/target/extracted/dependencies/ ./
COPY --from=build /workspace/target/extracted/spring-boot-loader/ ./
COPY --from=build /workspace/target/extracted/snapshot-dependencies/ ./
COPY --from=build /workspace/target/extracted/application/ ./

USER 10001:10001

# La cache DNS de la JVM ya es la del diseño (30 s, 10 s para los fallos): son los valores por defecto del JDK 25
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError -Duser.timezone=UTC"

EXPOSE 8080 8081

HEALTHCHECK --interval=30s --timeout=3s --start-period=60s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8081/actuator/health/liveness || exit 1

ENTRYPOINT ["java", "-jar", "opswatch.jar"]
