FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src src
RUN mvn -B package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/target/patchwork-api.jar app.jar
USER 10001
ENTRYPOINT ["java", "-jar", "app.jar"]
