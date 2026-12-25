FROM maven:3.9.11-eclipse-temurin-21 AS builder

WORKDIR /app
COPY maven-settings.xml /opt/maven/settings.xml
COPY pom.xml .
COPY .mvn ./.mvn
COPY src ./src
# 直接打包并复用依赖缓存，避免预下载未使用的插件；并发构建时锁定仓库缓存。
RUN --mount=type=cache,id=novanova-studio-maven,target=/app/.maven-repository,sharing=locked mvn -B -ntp -s /opt/maven/settings.xml -DskipTests package

# 将 fat jar 拆成 dependencies / application 等分层：依赖层几乎不变，发布时只需传输体积很小的 application 层。
FROM eclipse-temurin:21-jre AS extractor

WORKDIR /extract
COPY --from=builder /app/target/server-0.0.1-SNAPSHOT.jar application.jar
RUN java -Djarmode=tools -jar application.jar extract --layers --destination extracted

FROM eclipse-temurin:21-jre

# 默认使用中国标准时间，Compose 可通过 TZ 环境变量覆盖。
ENV TZ=Asia/Shanghai

WORKDIR /app
COPY --from=extractor /extract/extracted/dependencies/ ./
COPY --from=extractor /extract/extracted/spring-boot-loader/ ./
COPY --from=extractor /extract/extracted/snapshot-dependencies/ ./
COPY --from=extractor /extract/extracted/application/ ./

EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/application.jar"]
