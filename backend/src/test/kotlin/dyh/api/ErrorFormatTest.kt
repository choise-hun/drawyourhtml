package dyh.api

import dyh.db.DatabaseFactory
import dyh.module
import dyh.support.TEST_ORIGIN
import dyh.support.TestDb
import dyh.support.TestJwt
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.testing.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonPrimitive
import java.sql.DriverManager
import java.util.UUID
import kotlin.test.*

@Serializable
private data class EchoBody(val name: String)

/** F5-1 명세 §7 T14·T15·T19·T20 */
class ErrorFormatTest {

    @Test
    fun `T14 깨진 본문은 400 INVALID_INPUT, 처리 안 된 예외는 500 INTERNAL_ERROR이고 둘 다 규격 모양`() = testApplication {
        configureApiTestApp()
        application {
            routing {
                post("/api/v1/test-echo") { call.respond(call.receive<EchoBody>()) }
                get("/api/v1/test-boom") { error("boom-secret-marker") }
            }
        }

        val bad = client.post("/api/v1/test-echo") {
            contentType(ContentType.Application.Json)
            setBody("{\"name\": ")
        }
        assertEquals(HttpStatusCode.BadRequest, bad.status)
        assertEquals("no-store", bad.headers[HttpHeaders.CacheControl])
        val badText = bad.bodyAsText()
        val badError = assertStandardError(badText, "INVALID_INPUT")
        assertEquals("요청 형식이 올바르지 않습니다.", badError.getValue("message").toString().trim('"'))
        assertEquals(JsonNull, badError.getValue("detail"), "detail은 키가 있고 값이 null")
        assertFalse(badText.contains("Exception") || badText.contains("EchoBody"), "역직렬화 원인 노출 금지: $badText")

        // 정상 본문은 통과(테스트 라우트가 살아 있음을 확인)
        val ok = client.post("/api/v1/test-echo") {
            contentType(ContentType.Application.Json)
            setBody("{\"name\":\"a\"}")
        }
        assertEquals(HttpStatusCode.OK, ok.status)

        val boom = client.get("/api/v1/test-boom")
        assertEquals(HttpStatusCode.InternalServerError, boom.status)
        assertEquals("no-store", boom.headers[HttpHeaders.CacheControl])
        val boomText = boom.bodyAsText()
        val boomError = assertStandardError(boomText, "INTERNAL_ERROR")
        assertEquals(JsonNull, boomError.getValue("detail"))
        assertFalse(boomText.contains("boom-secret-marker") || boomText.contains("at dyh."), "스택·원인 노출 금지: $boomText")
    }

    @Test
    fun `T14b CORS가 직접 만든 403도 규격 모양과 no-store`() = testApplication {
        configureApiTestApp()
        val evil = "https://evil.example.com"
        val cases = listOf(
            "단순 요청" to client.get("/api/v1/me") { header(HttpHeaders.Origin, evil) },
            "preflight" to client.options("/api/v1/me") {
                header(HttpHeaders.Origin, evil)
                header(HttpHeaders.AccessControlRequestMethod, "GET")
            }
        )
        for ((name, res) in cases) {
            assertEquals(HttpStatusCode.Forbidden, res.status, name)
            assertEquals("no-store", res.headers[HttpHeaders.CacheControl], name)
            assertStandardError(res.bodyAsText(), "FORBIDDEN")
        }
    }

    @Test
    fun `T15 검증기나 DB 설정이 없으면 401이 아니라 503 SERVER_MISCONFIGURED`() {
        for ((name, noAuth) in listOf("인증 설정 없음" to true, "DB 설정 없음" to false)) {
            testApplication {
                if (noAuth) configureApiTestApp(authConfig = null) else configureApiTestApp(dbConfig = null)
                val res = client.get("/api/v1/me") {
                    header(HttpHeaders.Authorization, "Bearer ${TestJwt.token(UUID.randomUUID())}")
                }
                assertEquals(HttpStatusCode.ServiceUnavailable, res.status, name)
                assertStandardError(res.bodyAsText(), "SERVER_MISCONFIGURED")
            }
        }
    }

    @Test
    fun `T19 운영 환경에서 필수 설정이 없으면 기동에 실패한다`() {
        val failure = assertFails {
            testApplication {
                application {
                    module(
                        dbConfig = null,
                        authConfig = null,
                        allowedOrigins = listOf(TEST_ORIGIN),
                        appEnv = "production"
                    )
                }
                startApplication()
            }
        }
        assertTrue(failure.message.orEmpty().contains("SUPABASE_URL"), "누락 변수 이름을 알려야 한다: ${failure.message}")
    }

    @Test
    fun `T20 빈 DB에 마이그레이션하면 표는 dyh 스키마에만 생긴다`() {
        val base = TestDb.config
        val dbName = "dyh_migrate_" + UUID.randomUUID().toString().replace("-", "").take(12)
        DriverManager.getConnection(base.jdbcUrl, base.username, base.password).use { conn ->
            conn.createStatement().use { it.execute("CREATE DATABASE $dbName") }
        }
        val freshUrl = base.jdbcUrl.substringBeforeLast('/') + "/" + dbName
        DatabaseFactory.createDataSource(base.copy(jdbcUrl = freshUrl, maximumPoolSize = 2)).use { ds ->
            val result = DatabaseFactory.migrate(ds)
            assertEquals(9, result.migrationsExecuted) // V1~V9
        }

        DriverManager.getConnection(freshUrl, base.username, base.password).use { conn ->
            fun tables(schema: String): Set<String> = conn.prepareStatement(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = ?"
            ).use { st ->
                st.setString(1, schema)
                st.executeQuery().use { rs -> buildSet { while (rs.next()) add(rs.getString(1)) } }
            }
            assertEquals(
                setOf(
                    "users",
                    "personal_access_tokens",
                    "projects",
                    "project_members",
                    "documents",
                    "document_operations",
                    "frames",
                    "frame_history",
                    "project_assets",
                    "project_parts",
                    "setup_tickets",
                    "agent_connections",
                    "agent_publish_jobs",
                    "agent_publish_assets",
                    "project_invitations",
                    "collaboration_invite_daily",
                    "project_invitation_mail",
                    "flyway_schema_history"
                ),
                tables("dyh")
            )
            assertEquals(emptySet(), tables("public"), "public(Data API 노출 스키마)에는 표가 없어야 한다")
        }
    }
}
