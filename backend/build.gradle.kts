import org.gradle.api.tasks.testing.logging.TestExceptionFormat

// 구조 참고: doloop ce8fc6b build.gradle.kts. 버전은 F5-1 명세 §1 C4 표(2026-12-04 Maven Central·OSV 조회).
// Gradle wrapper 9.3.0 — Kotlin 2.3.20–2.3.21 공식 호환 범위 7.6.3–9.3.0(kotlinlang.org/docs/gradle-configure-project.html, 2026-12-04 확인)
plugins {
    kotlin("jvm") version "2.3.21"
    kotlin("plugin.serialization") version "2.3.21"
    application
}

group = "dyh"
version = "0.1.0"

repositories {
    mavenCentral()
    // Release jar의 SHA-256은 gradle/verification-metadata.xml에서 검증한다.
    exclusiveContent {
        forRepository {
            ivy {
                url = uri("https://github.com/choise-hun/auth-kit/releases/download")
                patternLayout { artifact("v[revision]/[artifact]-[revision].[ext]") }
                metadataSources { artifact() }
            }
        }
        filter { includeGroup("authkit") }
    }
}

val ktorVersion = "3.6.2"
val logbackVersion = "1.5.38"
val exposedVersion = "0.61.0"
val flywayVersion = "10.22.0"
val hikariVersion = "6.3.3"
val postgresDriverVersion = "42.7.15"

dependencies {
    implementation("authkit:auth-kit-jvm:0.2.0")
    implementation("io.ktor:ktor-server-core-jvm:$ktorVersion")
    implementation("io.ktor:ktor-server-netty-jvm:$ktorVersion")
    implementation("io.ktor:ktor-server-websockets-jvm:$ktorVersion")
    implementation("io.ktor:ktor-server-content-negotiation-jvm:$ktorVersion")
    implementation("io.ktor:ktor-serialization-kotlinx-json-jvm:$ktorVersion")
    implementation("io.ktor:ktor-server-status-pages-jvm:$ktorVersion")
    implementation("io.ktor:ktor-server-cors-jvm:$ktorVersion")
    implementation("io.ktor:ktor-server-forwarded-header-jvm:$ktorVersion")
    implementation("io.ktor:ktor-server-call-logging-jvm:$ktorVersion")
    implementation("ch.qos.logback:logback-classic:$logbackVersion")

    // Database: Flyway + Exposed + HikariCP + PostgreSQL
    implementation("org.flywaydb:flyway-core:$flywayVersion")
    implementation("org.flywaydb:flyway-database-postgresql:$flywayVersion")
    implementation("org.jetbrains.exposed:exposed-core:$exposedVersion")
    implementation("org.jetbrains.exposed:exposed-jdbc:$exposedVersion")
    implementation("org.jetbrains.exposed:exposed-java-time:$exposedVersion")
    implementation("com.zaxxer:HikariCP:$hikariVersion")
    implementation("org.postgresql:postgresql:$postgresDriverVersion")

    testImplementation("io.ktor:ktor-server-test-host-jvm:$ktorVersion")
    testImplementation(kotlin("test-junit5"))
}

kotlin {
    jvmToolchain(21)
    compilerOptions {
        // H-ENV-02: 경고를 남기지 않는다
        allWarningsAsErrors.set(true)
    }
}

application {
    mainClass.set("dyh.MainKt")
}

tasks.test {
    useJUnitPlatform()
    testLogging {
        events("passed", "skipped", "failed")
        showStandardStreams = true
        showExceptions = true
        showCauses = true
        showStackTraces = true
        exceptionFormat = TestExceptionFormat.FULL
    }
}

tasks.register<JavaExec>("publishWorker") {
    classpath = sourceSets.main.get().runtimeClasspath
    mainClass.set("dyh.mcp.publish.PublishWorkerKt")
    workingDir = rootDir.parentFile
}
