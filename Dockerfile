# syntax=docker/dockerfile:1
# Imagen de la aplicación (docs/devops/docker.md). Imágenes base fijadas por digest; Dependabot las actualiza.

# ---------- build ----------
FROM eclipse-temurin:25-jdk-alpine@sha256:22edbb1021420ae6e248519d1af07577742314d67d4c60fcbb2e285b7e47fa78 AS build
WORKDIR /workspace

# Primero las dependencias: esta capa se cachea mientras el pom no cambie
COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN --mount=type=cache,target=/root/.m2 ./mvnw -B -q dependency:go-offline

COPY src/main/ src/main/
# Los tests corren en el job build de CI; aquí solo se compila y se empaqueta
RUN --mount=type=cache,target=/root/.m2 ./mvnw -B -q package -Dmaven.test.skip=true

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
