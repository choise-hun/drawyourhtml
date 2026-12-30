// 이식 원본: doloop ce8fc6b src/test/kotlin/<doloop 패키지>/auth/AuthAndProfileApiTest.kt
// 275-341(JWT 실패), 344-412(JWKS 캐시), 415-441(CORS), 866-934(이름 100자·A↔B) — F5-1 명세 §7 T1~T13·T16·T17
package dyh.auth

import authkit.HttpJwksProvider
import authkit.SupabaseJwtVerifier
import com.sun.net.httpserver.HttpServer
import dyh.collaboration.CollaborationConfig
import dyh.collaboration.InvitationKeys
import dyh.db.UsersTable
import dyh.support.MutableClock
import dyh.support.TEST_ORIGIN
import dyh.support.TestDb
import dyh.support.TestJwt
import dyh.support.TestPat
import dyh.support.TestUser
import dyh.support.Ws.createProject
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import dyh.user.UserService
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.testing.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.deleteWhere
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import org.junit.jupiter.api.BeforeEach
import java.net.InetSocketAddress
import java.net.URI
import java.time.Duration
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*

class AuthApiTest {

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    private fun body(text: String): JsonObject = Json.parseToJsonElement(text).jsonObject

    private fun userRow(id: UUID): Pair<String, String>? = transaction(TestDb.database) {
        UsersTable.selectAll().where { UsersTable.id eq id }.singleOrNull()
            ?.let { it[UsersTable.email] to it[UsersTable.displayName] }
    }

    @Test
    fun `T1 health는 인증과 DB 없이 200`() = testApplication {
        configureApiTestApp(dbConfig = null, authConfig = null)
        val res = client.get("/health")
        assertEquals(HttpStatusCode.OK, res.status)
        assertEquals(buildJsonObject { put("status", "ok") }, body(res.bodyAsText()))
    }

    @Test
    fun `T2 미존재 v1 경로는 토큰 유무와 무관하게 404`() = testApplication {
        configureApiTestApp()
        for (method in listOf(HttpMethod.Get, HttpMethod.Post)) {
            val noToken = client.request("/api/v1/nope") { this.method = method }
            assertEquals(HttpStatusCode.NotFound, noToken.status, "$method 토큰 없음")
            assertStandardError(noToken.bodyAsText(), "NOT_FOUND")

            val withToken = client.request("/api/v1/nope") {
                this.method = method
                header(HttpHeaders.Authorization, "Bearer ${TestJwt.token(UUID.randomUUID())}")
            }
            assertEquals(HttpStatusCode.NotFound, withToken.status, "$method 토큰 있음")
            assertStandardError(withToken.bodyAsText(), "NOT_FOUND")
        }
        assertEquals(0, TestDb.userCount())
    }

    @Test
    fun `T3 미존재 루트 경로도 규격 404`() = testApplication {
        configureApiTestApp()
        val res = client.get("/nope")
        assertEquals(HttpStatusCode.NotFound, res.status)
        assertEquals("no-store", res.headers[HttpHeaders.CacheControl])
        assertStandardError(res.bodyAsText(), "NOT_FOUND")
    }

    @Test
    fun `AK8b T2 REST와 실시간 티켓은 client_id가 있는 JWT를 거절한다`() = testApplication {
        val config = CollaborationConfig(InvitationKeys("test", mapOf("test" to ByteArray(32)))) { _, _ ->
            error("Realtime must not call the email verifier")
        }
        configureApiTestApp(collaborationConfig = config)
        val owner = TestUser.create("owner")
        val project = client.createProject(owner)
        val sub = owner.id.toString()
        val direct = TestJwt.token(sub)
        val oauth = TestJwt.token(sub, clientId = UUID.randomUUID().toString())

        suspend fun me(token: String) = client.get("/api/v1/me") { bearerAuth(token) }
        suspend fun ticket(token: String) = client.post("/api/v1/projects/$project/realtime-ticket") {
            bearerAuth(token)
        }

        assertEquals(HttpStatusCode.OK, me(direct).status)
        // 실시간 리스너가 준비될 때까지 기존 RealtimeTest와 같은 한도로 기다린다.
        val issued = withTimeout(8000) {
            var response = ticket(direct)
            while (response.status == HttpStatusCode.ServiceUnavailable) {
                delay(20)
                response = ticket(direct)
            }
            response
        }
        assertEquals(HttpStatusCode.Created, issued.status)
        assertTrue(body(issued.bodyAsText()).getValue("ticket").jsonPrimitive.content.isNotBlank())

        for (response in listOf(me(oauth), ticket(oauth))) {
            assertEquals(HttpStatusCode.Unauthorized, response.status)
            val text = response.bodyAsText()
            assertStandardError(text, "UNAUTHORIZED")
            assertFalse(text.contains(oauth))
        }
    }

    @Test
    fun `T4 JWT 실패 전수는 모두 401이고 토큰을 노출하지 않으며 users를 만들지 않는다`() = testApplication {
        configureApiTestApp()
        val sub = UUID.randomUUID().toString()
        val now = TestJwt.FIXED_NOW.epochSecond
        val valid = TestJwt.token(sub = sub)
        val (h, p, _) = valid.split('.')

        // 이름 → Authorization 헤더 값(null = 헤더 없음)
        val cases: List<Pair<String, String?>> = listOf(
            "헤더 없음" to null,
            "Bearer 아님" to "Basic $valid",
            "빈 토큰" to "Bearer    ",
            "형식(두 조각)" to "Bearer $h.$p",
            "위조 서명" to "Bearer ${TestJwt.token(sub = sub, privateKey = TestJwt.wrongEcKeyPair.private)}",
            "alg HS256" to "Bearer ${TestJwt.token(sub = sub, alg = "HS256")}",
            "alg none" to "Bearer ${TestJwt.token(sub = sub, alg = "none")}",
            "모르는 kid" to "Bearer ${TestJwt.token(sub = sub, kid = "unknown-kid")}",
            "키-알고리즘 불일치" to "Bearer ${TestJwt.token(sub = sub, kid = TestJwt.RSA_KID)}",
            "iss 다름" to "Bearer ${TestJwt.token(sub = sub, iss = "https://other.supabase.co/auth/v1")}",
            "aud 다름" to "Bearer ${TestJwt.token(sub = sub, aud = "anon")}",
            "만료" to "Bearer ${TestJwt.token(sub = sub, exp = now - 10)}",
            "nbf 미래" to "Bearer ${TestJwt.token(sub = sub, nbf = now + 60)}",
            "sub UUID 아님" to "Bearer ${TestJwt.token(sub = "not-a-uuid")}"
        )

        for ((name, authHeader) in cases) {
            val res = client.get("/api/v1/me") {
                if (authHeader != null) header(HttpHeaders.Authorization, authHeader)
            }
            assertEquals(HttpStatusCode.Unauthorized, res.status, name)
            val text = res.bodyAsText()
            assertStandardError(text, "UNAUTHORIZED")
            if (authHeader != null) {
                val raw = authHeader.substringAfter(' ').trim()
                if (raw.isNotEmpty()) assertFalse(text.contains(raw), "$name: 응답에 토큰 원문이 있으면 안 된다")
            }
        }
        assertEquals(0, TestDb.userCount(), "실패한 인증은 users를 만들지 않는다")
    }

    @Test
    fun `T4b 헤더와 페이로드 클레임이 비원시 JSON 타입이어도 500이 아니라 401`() = testApplication {
        configureApiTestApp()
        val sub = UUID.randomUUID().toString()
        val exp = TestJwt.FIXED_NOW.epochSecond + 3600
        fun payload(extra: String) =
            """{"iss":"${TestJwt.TEST_ISSUER}","aud":"authenticated","sub":"$sub","exp":$exp,$extra}"""
        val okHeader = """{"alg":"ES256","typ":"JWT","kid":"${TestJwt.EC_KID}"}"""
        val okPayloadBase = payload(""""email":"a@example.com"""")

        val tokens = listOf(
            "alg 배열" to TestJwt.rawToken("""{"alg":[],"kid":"${TestJwt.EC_KID}"}""", okPayloadBase),
            "alg 객체" to TestJwt.rawToken("""{"alg":{},"kid":"${TestJwt.EC_KID}"}""", okPayloadBase),
            "kid 배열" to TestJwt.rawToken("""{"alg":"ES256","kid":[]}""", okPayloadBase),
            "iss 객체" to TestJwt.rawToken(okHeader, """{"iss":{},"aud":"authenticated","sub":"$sub","exp":$exp}"""),
            "exp 배열" to TestJwt.rawToken(
                okHeader, """{"iss":"${TestJwt.TEST_ISSUER}","aud":"authenticated","sub":"$sub","exp":[]}"""
            ),
            "nbf 객체" to TestJwt.rawToken(okHeader, payload(""""nbf":{}""")),
            "sub 배열" to TestJwt.rawToken(
                okHeader, """{"iss":"${TestJwt.TEST_ISSUER}","aud":"authenticated","sub":[],"exp":$exp}"""
            ),
            "email 배열" to TestJwt.rawToken(okHeader, payload(""""email":[]""")),
            "full_name 객체" to TestJwt.rawToken(okHeader, payload(""""user_metadata":{"full_name":{}}"""))
        )
        for ((name, token) in tokens) {
            val res = client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $token") }
            assertEquals(HttpStatusCode.Unauthorized, res.status, name)
            assertStandardError(res.bodyAsText(), "UNAUTHORIZED")
        }
        assertEquals(0, TestDb.userCount())
    }

    @Test
    fun `T5 익명 로그인 토큰은 401`() = testApplication {
        configureApiTestApp()
        val res = client.get("/api/v1/me") {
            header(HttpHeaders.Authorization, "Bearer ${TestJwt.token(sub = UUID.randomUUID().toString(), isAnonymous = true)}")
        }
        assertEquals(HttpStatusCode.Unauthorized, res.status)
        val error = assertStandardError(res.bodyAsText(), "UNAUTHORIZED")
        assertEquals("익명 로그인 토큰은 사용할 수 없습니다.", error.getValue("message").jsonPrimitive.content)
        assertEquals(0, TestDb.userCount())

        // is_anonymous=false는 통과(키가 있다는 것만으로 막지 않는다)
        val ok = client.get("/api/v1/me") {
            header(HttpHeaders.Authorization, "Bearer ${TestJwt.token(sub = UUID.randomUUID().toString(), isAnonymous = false)}")
        }
        assertEquals(HttpStatusCode.OK, ok.status)
    }

    @Test
    fun `T6 T7 첫 JWT는 users를 만들고 이메일 변경만 반영하며 이름은 덮지 않는다`() = testApplication {
        configureApiTestApp()
        val id = UUID.randomUUID()
        val longName = "가".repeat(120)

        val first = client.get("/api/v1/me") {
            header(HttpHeaders.Authorization, "Bearer ${TestJwt.token(id, email = "mina@example.com", fullName = longName)}")
        }
        assertEquals(HttpStatusCode.OK, first.status)
        val me = body(first.bodyAsText())
        assertEquals(setOf("id", "email", "displayName", "authKind", "drawingVersion", "annotationVersion"), me.keys)
        assertEquals("1", me.getValue("drawingVersion").jsonPrimitive.content)
        assertEquals("1", me.getValue("annotationVersion").jsonPrimitive.content)
        assertEquals(id.toString(), me.getValue("id").jsonPrimitive.content)
        assertEquals("jwt", me.getValue("authKind").jsonPrimitive.content)
        assertEquals("가".repeat(100), me.getValue("displayName").jsonPrimitive.content, "이름 힌트는 100자로 자른다")
        assertEquals(1, TestDb.userCount())
        assertEquals("mina@example.com" to "가".repeat(100), userRow(id))

        // T7: 이메일만 바뀐 토큰 → email 갱신, display_name 유지
        val second = client.get("/api/v1/me") {
            header(HttpHeaders.Authorization, "Bearer ${TestJwt.token(id, email = "mina@new.example.com", fullName = "다른 이름")}")
        }
        assertEquals(HttpStatusCode.OK, second.status)
        val me2 = body(second.bodyAsText())
        assertEquals("mina@new.example.com", me2.getValue("email").jsonPrimitive.content)
        assertEquals("가".repeat(100), me2.getValue("displayName").jsonPrimitive.content)
        assertEquals(1, TestDb.userCount())
        assertEquals("mina@new.example.com" to "가".repeat(100), userRow(id))
    }

    @Test
    fun `T8 같은 사용자의 동시 첫 요청 10개는 모두 200이고 users는 1행`() = testApplication {
        configureApiTestApp()
        val id = UUID.randomUUID()
        val token = TestJwt.token(id)
        val statuses = coroutineScope {
            (1..10).map {
                async { client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $token") }.status }
            }.awaitAll()
        }
        assertEquals(List(10) { HttpStatusCode.OK }, statuses)
        assertEquals(1, TestDb.userCount())
    }

    @Test
    fun `T9 PAT로 me를 부르면 소유자로 인증되고 사용 기록이 남는다`() = testApplication {
        configureApiTestApp()
        val owner = UUID.randomUUID()
        TestDb.insertUser(owner, email = "owner@example.com", displayName = "owner")
        val raw = TestPat.insert(owner)

        val res = client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $raw") }
        assertEquals(HttpStatusCode.OK, res.status)
        val me = body(res.bodyAsText())
        assertEquals(owner.toString(), me.getValue("id").jsonPrimitive.content)
        assertEquals("pat", me.getValue("authKind").jsonPrimitive.content)
        assertEquals("owner@example.com", me.getValue("email").jsonPrimitive.content)
        assertFalse(res.bodyAsText().contains(raw))
        assertEquals(TestJwt.FIXED_NOW, TestPat.lastUsedAt(raw))
    }

    @Test
    fun `T10 PAT 실패 4종은 같은 401 메시지이고 쓰기가 없다`() = testApplication {
        configureApiTestApp()
        val owner = UUID.randomUUID()
        TestDb.insertUser(owner)
        val revoked = TestPat.insert(owner, revokedAt = TestJwt.FIXED_NOW.minusSeconds(60))
        val expired = TestPat.insert(owner, expiresAt = TestJwt.FIXED_NOW)
        val unknown = PatTokens.generate().first
        val malformed = PatTokens.PREFIX + "too-short"

        val messages = mutableSetOf<String>()
        for ((name, raw) in listOf("폐기" to revoked, "만료" to expired, "미존재" to unknown, "형식 오류" to malformed)) {
            val res = client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $raw") }
            assertEquals(HttpStatusCode.Unauthorized, res.status, name)
            val text = res.bodyAsText()
            assertFalse(text.contains(raw), "$name: 토큰 원문 노출")
            messages += assertStandardError(text, "UNAUTHORIZED").getValue("message").jsonPrimitive.content
        }
        assertEquals(setOf(UserService.INVALID_PAT_MESSAGE), messages, "실패 이유를 구별할 수 없어야 한다")
        assertNull(TestPat.lastUsedAt(revoked))
        assertNull(TestPat.lastUsedAt(expired))
    }

    @Test
    fun `T11 acceptPat=false 라우트는 PAT를 거절하고 JWT만 받는다`() = testApplication {
        configureApiTestApp()
        application {
            routing {
                route("/api/v1/test-jwt-only") {
                    install(AuthPlugin) {
                        jwtVerifier = SupabaseJwtVerifier(TestJwt.authConfig)
                        userService = UserService(TestDb.database, TestJwt.TEST_CLOCK)
                    }
                    get { call.respondText(call.requireAuth().userId.toString()) }
                }
            }
        }
        val owner = UUID.randomUUID()
        TestDb.insertUser(owner)
        val raw = TestPat.insert(owner)

        val patRes = client.get("/api/v1/test-jwt-only") { header(HttpHeaders.Authorization, "Bearer $raw") }
        assertEquals(HttpStatusCode.Unauthorized, patRes.status)
        val error = assertStandardError(patRes.bodyAsText(), "UNAUTHORIZED")
        assertEquals("이 경로는 개인 액세스 토큰을 받지 않습니다.", error.getValue("message").jsonPrimitive.content)
        assertNull(TestPat.lastUsedAt(raw), "거절된 PAT는 사용 기록을 남기지 않는다")

        val jwtRes = client.get("/api/v1/test-jwt-only") { header(HttpHeaders.Authorization, "Bearer ${TestJwt.token(owner)}") }
        assertEquals(HttpStatusCode.OK, jwtRes.status)
        assertEquals(owner.toString(), jwtRes.bodyAsText())
    }

    @Test
    fun `T12 A와 B는 각자 자기 id만 받고 사용자 삭제 후 그 PAT는 401`() = testApplication {
        configureApiTestApp()
        val a = UUID.randomUUID()
        val b = UUID.randomUUID()
        TestDb.insertUser(b, email = "b@example.com")
        val bPat = TestPat.insert(b)

        val aRes = client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer ${TestJwt.token(a, email = "a@example.com")}") }
        assertEquals(a.toString(), body(aRes.bodyAsText()).getValue("id").jsonPrimitive.content)
        val bRes = client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $bPat") }
        assertEquals(b.toString(), body(bRes.bodyAsText()).getValue("id").jsonPrimitive.content)

        val aPat = TestPat.insert(a)
        assertEquals(HttpStatusCode.OK, client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $aPat") }.status)
        transaction(TestDb.database) { UsersTable.deleteWhere { UsersTable.id eq a } }
        val afterDelete = client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $aPat") }
        assertEquals(HttpStatusCode.Unauthorized, afterDelete.status, "CASCADE로 A의 PAT도 사라져야 한다")
        assertEquals(b.toString(), body(client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $bPat") }.bodyAsText())
            .getValue("id").jsonPrimitive.content)
    }

    @Test
    fun `T13 PAT 사용 기록은 60초 이상 지났을 때만 갱신한다`() {
        val clock = MutableClock()
        testApplication {
            configureApiTestApp(clock = clock)
            val owner = UUID.randomUUID()
            TestDb.insertUser(owner)
            val raw = TestPat.insert(owner)
            val t0 = TestJwt.FIXED_NOW
            suspend fun call() = assertEquals(
                HttpStatusCode.OK,
                client.get("/api/v1/me") { header(HttpHeaders.Authorization, "Bearer $raw") }.status
            )

            call()
            assertEquals(t0, TestPat.lastUsedAt(raw))

            clock.now = t0.plusSeconds(30)
            call()
            assertEquals(t0, TestPat.lastUsedAt(raw), "60초 안에는 쓰지 않는다")

            clock.now = t0.plusSeconds(61)
            call()
            assertEquals(t0.plusSeconds(61), TestPat.lastUsedAt(raw))
        }
    }

    @Test
    fun `T13b 같은 PAT의 동시 요청은 사용 기록을 한 번만 쓴다`() = runBlocking<Unit> {
        val owner = UUID.randomUUID()
        TestDb.insertUser(owner)
        val raw = TestPat.insert(owner)
        val service = UserService(TestDb.database, MutableClock())
        transaction(TestDb.database) {
            exec("CREATE TABLE dyh.pat_update_log (n INT)")
            exec(
                "CREATE FUNCTION dyh.pat_update_log_fn() RETURNS trigger AS \$\$ " +
                    "BEGIN INSERT INTO dyh.pat_update_log VALUES (1); RETURN NEW; END \$\$ LANGUAGE plpgsql"
            )
            exec(
                "CREATE TRIGGER pat_update_log_trg BEFORE UPDATE ON dyh.personal_access_tokens " +
                    "FOR EACH ROW EXECUTE FUNCTION dyh.pat_update_log_fn()"
            )
        }
        try {
            coroutineScope { (1..20).map { async { service.verifyPat(raw) } }.awaitAll() }
            val writes = transaction(TestDb.database) {
                exec("SELECT count(*) FROM dyh.pat_update_log") { rs -> rs.next(); rs.getLong(1) }
            }
            assertEquals(1L, writes, "조건부 UPDATE로 원자화하면 동시 요청 중 하나만 쓴다")
        } finally {
            transaction(TestDb.database) {
                exec("DROP TRIGGER pat_update_log_trg ON dyh.personal_access_tokens")
                exec("DROP FUNCTION dyh.pat_update_log_fn()")
                exec("DROP TABLE dyh.pat_update_log")
            }
        }
    }

    @Test
    fun `T16 CORS는 허용 출처에만 헤더를 주고 자격 증명은 허용하지 않는다`() = testApplication {
        configureApiTestApp()
        val token = TestJwt.token(UUID.randomUUID())

        val okRes = client.get("/api/v1/me") {
            header(HttpHeaders.Origin, TEST_ORIGIN)
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertEquals(HttpStatusCode.OK, okRes.status)
        assertEquals(TEST_ORIGIN, okRes.headers[HttpHeaders.AccessControlAllowOrigin])
        assertNull(okRes.headers[HttpHeaders.AccessControlAllowCredentials])

        val errRes = client.get("/api/v1/me") { header(HttpHeaders.Origin, TEST_ORIGIN) }
        assertEquals(HttpStatusCode.Unauthorized, errRes.status)
        assertEquals(TEST_ORIGIN, errRes.headers[HttpHeaders.AccessControlAllowOrigin])
        assertNull(errRes.headers[HttpHeaders.AccessControlAllowCredentials])

        val evilRes = client.get("/api/v1/me") {
            header(HttpHeaders.Origin, "https://evil.example.com")
            header(HttpHeaders.Authorization, "Bearer $token")
        }
        assertNull(evilRes.headers[HttpHeaders.AccessControlAllowOrigin])
    }

    @Test
    fun `T17 JWKS 기본 캐시는 10분이고 실패 뒤 10초 안에는 다시 조회하지 않는다`() = runBlocking<Unit> {
        val requestCount = AtomicInteger(0)
        val shouldFail = AtomicBoolean(false)
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/auth/v1/.well-known/jwks.json") { exchange ->
            requestCount.incrementAndGet()
            if (shouldFail.get()) {
                exchange.sendResponseHeaders(500, -1)
                exchange.close()
            } else {
                val bytes = TestJwt.jwksJson.toByteArray(Charsets.UTF_8)
                exchange.responseHeaders.add("Content-Type", "application/json")
                exchange.sendResponseHeaders(200, bytes.size.toLong())
                exchange.responseBody.use { it.write(bytes) }
            }
        }
        server.start()
        try {
            val clock = MutableClock()
            // cacheTtl은 넘기지 않는다 — 기본값(C5)을 검사한다
            val provider = HttpJwksProvider(
                jwksUri = URI("http://127.0.0.1:${server.address.port}/auth/v1/.well-known/jwks.json"),
                clock = clock
            )
            val t0 = clock.now

            assertNotNull(provider.resolveKey(TestJwt.EC_KID))
            assertEquals(1, requestCount.get())

            clock.now = t0.plus(Duration.ofMinutes(9))
            assertNotNull(provider.resolveKey(TestJwt.EC_KID))
            assertEquals(1, requestCount.get(), "9분은 캐시 사용")

            clock.now = t0.plus(Duration.ofMinutes(11))
            assertNotNull(provider.resolveKey(TestJwt.EC_KID))
            assertEquals(2, requestCount.get(), "11분이면 다시 조회(1시간 캐시 잔존 금지)")

            clock.now = t0.plus(Duration.ofMinutes(22))
            shouldFail.set(true)
            assertNotNull(provider.resolveKey(TestJwt.EC_KID), "조회 실패 시 기존 캐시 키로 응답")
            assertEquals(3, requestCount.get())

            clock.now = clock.now.plusSeconds(3)
            provider.resolveKey(TestJwt.EC_KID)
            provider.resolveKey("unknown-kid")
            assertEquals(3, requestCount.get(), "실패 뒤 10초 안에는 다시 조회하지 않는다")

            clock.now = clock.now.plusSeconds(10)
            shouldFail.set(false)
            assertNotNull(provider.resolveKey(TestJwt.EC_KID))
            assertEquals(4, requestCount.get())
        } finally {
            server.stop(0)
        }
    }
}
