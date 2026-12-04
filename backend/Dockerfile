FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
COPY gradlew settings.gradle.kts build.gradle.kts ./
COPY gradle ./gradle
RUN chmod +x gradlew && ./gradlew --no-daemon --version
COPY src ./src
RUN ./gradlew --no-daemon installDist -x test

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /src/build/install/drawyourhtml-backend /app
RUN useradd -r -u 10001 app
USER app
ENV APP_ENV=production
EXPOSE 8080
CMD ["/app/bin/drawyourhtml-backend"]
