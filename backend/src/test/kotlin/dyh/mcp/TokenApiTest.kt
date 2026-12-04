// F6-2 명세 §7 A1~A4 — 토큰 T1~T3·티켓 T4~T5·인증 범위·로그 누출
package dyh.mcp

import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import dyh.mcp.Mcp.mcp
import dyh.support.MutableClock
import dyh.support.TestDb
import dyh.support.TestPat
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import io.ktor.client.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.testing.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import org.slf4j.LoggerFactory
import java.time.Duration
import java.util.UUID
import kotlin.test.*

class TokenApiTest {

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    private suspend fun HttpClient.createToken(user: TestUser, name: String = "Claude Code"): HttpResponse =
        call(HttpMethod.Post, "/api/v1/mcp/tokens", user, buildJsonObject { put("name", name) })

    private suspend fun HttpClient.ticket(user: TestUser): HttpResponse =
        call(HttpMethod.Post, "/api/v1/mcp/setup-tickets", user, buildJsonObject {})

    private suspend fun HttpClient.redeem(ticket: String, clientName: String = "Codex"): HttpResponse =
        post("/api/v1/mcp/setup-tickets/redeem") {
            setBody(TextContent(buildJsonObject {
                put("ticket", ticket)
                put("clientName", clientName)
            }.toString(), ContentType.Application.Json))
        }

    private suspend fun HttpClient.listProjectsWith(pat: String): HttpResponse =
        mcp(pat, Mcp.request("tools/call", buildJsonObject {
            put("name", "list_projects")
            putJsonObject("arguments") {}
        }), name = "list_projects")

    private fun activeTokens(userId: UUID) =
        Ws.count("SELECT count(*) FROM personal_access_tokens WHERE user_id = '$userId' AND revoked_at IS NULL").toInt()

    @Test
    fun `A1 발급 원문은 한 번만, 목록에 원문 없음, 폐기 뒤 그 PAT는 401, 남의 폐기는 204 무변경`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val b = TestUser.create("비")

        val res = client.createToken(a)
        assertEquals(HttpStatusCode.Created, res.status, res.bodyAsText())
        assertEquals("no-store", res.headers[HttpHeaders.CacheControl])
        val created = Ws.body(res.bodyAsText())
        assertEquals(setOf("id", "name", "tokenHint", "createdAt", "token"), created.keys)
        val raw = created.getValue("token").jsonPrimitive.content
        assertTrue(raw.startsWith("dyh_pat_") && raw.length == 51)
        assertEquals(raw.substring(8, 12), created.getValue("tokenHint").jsonPrimitive.content)

        // PAT로 MCP 사용 → 목록의 lastUsedAt이 생긴다
        assertEquals(HttpStatusCode.OK, client.listProjectsWith(raw).status)
        val listText = client.call(HttpMethod.Get, "/api/v1/mcp/tokens", a).bodyAsText()
        assertFalse(listText.contains(raw), "목록에 원문이 없어야 한다")
        assertFalse(listText.contains(raw.substring(8)), "목록에 원문 본체도 없어야 한다")
        val tokens = Ws.body(listText).getValue("tokens").jsonArray.map { it.jsonObject }
        assertEquals(1, tokens.size)
        assertEquals(setOf("id", "name", "tokenHint", "createdAt", "lastUsedAt"), tokens[0].keys)
        assertTrue(tokens[0].getValue("lastUsedAt") !is JsonNull)
        val id = tokens[0].getValue("id").jsonPrimitive.content

        // 남의 폐기·없는 id·형식 틀린 id: 204, 무변경
        for (path in listOf(id, UUID.randomUUID().toString(), "not-a-uuid")) {
            assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/$path", b).status)
        }
        assertEquals(1, activeTokens(a.id))
        assertEquals(HttpStatusCode.OK, client.listProjectsWith(raw).status)

        // 본인 폐기 → 그 PAT로 /mcp 401, 다시 폐기해도 204
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/$id", a).status)
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/$id", a).status)
        val after = client.listProjectsWith(raw)
        assertEquals(HttpStatusCode.Unauthorized, after.status)
        assertStandardError(after.bodyAsText(), "UNAUTHORIZED")
        assertEquals(0, Ws.body(client.call(HttpMethod.Get, "/api/v1/mcp/tokens", a).bodyAsText()).getValue("tokens").jsonArray.size)

        // 이름 규칙
        assertEquals(HttpStatusCode.BadRequest, client.createToken(a, "").status)
        assertEquals(HttpStatusCode.BadRequest, client.createToken(a, "ㄱ".repeat(61)).status)
    }

    @Test
    fun `A1 활성 토큰 10개 상한은 409, 상한에서 막힌 티켓 교환은 티켓을 소비하지 않는다`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        repeat(10) { assertEquals(HttpStatusCode.Created, client.createToken(a, "t$it").status) }
        val over = client.createToken(a, "넘침")
        assertEquals(HttpStatusCode.Conflict, over.status)
        assertEquals(10, assertStandardError(over.bodyAsText(), "TOKEN_LIMIT").getValue("detail").jsonObject.getValue("limit").jsonPrimitive.int)

        val ticket = Ws.body(client.ticket(a).bodyAsText()).getValue("ticket").jsonPrimitive.content
        val blocked = client.redeem(ticket)
        assertEquals(HttpStatusCode.Conflict, blocked.status)
        assertStandardError(blocked.bodyAsText(), "TOKEN_LIMIT")

        val one = Ws.body(client.call(HttpMethod.Get, "/api/v1/mcp/tokens", a).bodyAsText()).getValue("tokens").jsonArray[0]
        client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/" + one.jsonObject.getValue("id").jsonPrimitive.content, a)
        assertEquals(HttpStatusCode.Created, client.redeem(ticket).status, "롤백된 티켓은 아직 쓸 수 있다")
        assertEquals(10, activeTokens(a.id))
    }

    @Test
    fun `A2 티켓 정상 교환·재사용 401·6분 뒤 401·병렬 교환은 정확히 하나`() = testApplication {
        val clock = MutableClock()
        configureApiTestApp(clock = clock)
        val a = TestUser.create("에이")

        val res = client.ticket(a)
        assertEquals(HttpStatusCode.Created, res.status, res.bodyAsText())
        val t = Ws.body(res.bodyAsText())
        assertEquals(setOf("ticket", "expiresAt", "mcpUrl", "skillUrl"), t.keys)
        val ticket = t.getValue("ticket").jsonPrimitive.content
        assertTrue(ticket.startsWith("dyh_tkt_") && ticket.length == 51)
        assertEquals("http://localhost/mcp", t.getValue("mcpUrl").jsonPrimitive.content)
        assertEquals("http://localhost/SKILL.md", t.getValue("skillUrl").jsonPrimitive.content)
        assertEquals(clock.now.plus(Duration.ofMinutes(5)).toString(), t.getValue("expiresAt").jsonPrimitive.content)
        // 저장은 SHA-256 해시만
        val hashHex = dyh.auth.PatTokens.hash(ticket).joinToString("") { "%02x".format(it) }
        assertEquals(1L, Ws.count("SELECT count(*) FROM setup_tickets WHERE ticket_hash = decode('$hashHex', 'hex')"))

        val ok = client.redeem(ticket, "Codex")
        assertEquals(HttpStatusCode.Created, ok.status, ok.bodyAsText())
        val redeemed = Ws.body(ok.bodyAsText())
        assertEquals(setOf("token", "tokenId", "name", "mcpUrl"), redeemed.keys)
        assertEquals("Codex", redeemed.getValue("name").jsonPrimitive.content)
        val pat = redeemed.getValue("token").jsonPrimitive.content
        assertEquals(HttpStatusCode.OK, client.listProjectsWith(pat).status)

        val again = client.redeem(ticket)
        assertEquals(HttpStatusCode.Unauthorized, again.status)
        val err = assertStandardError(again.bodyAsText(), "INVALID_TICKET")
        assertEquals(JsonNull, err.getValue("detail"))

        // 만료: 6분 뒤
        val late = Ws.body(client.ticket(a).bodyAsText()).getValue("ticket").jsonPrimitive.content
        clock.now = clock.now.plus(Duration.ofMinutes(6))
        val expired = client.redeem(late)
        assertEquals(HttpStatusCode.Unauthorized, expired.status)
        // 없음·형식 틀림도 같은 본문
        val unknown = client.redeem("dyh_tkt_" + "A".repeat(43))
        val malformed = client.redeem("nope")
        assertEquals(expired.bodyAsText(), unknown.bodyAsText())
        assertEquals(expired.bodyAsText(), malformed.bodyAsText())

        // 병렬 10회
        val race = Ws.body(client.ticket(a).bodyAsText()).getValue("ticket").jsonPrimitive.content
        val before = activeTokens(a.id)
        val statuses = coroutineScope { (1..10).map { async { client.redeem(race, "c$it").status } }.awaitAll() }
        assertEquals(1, statuses.count { it == HttpStatusCode.Created }, statuses.toString())
        assertEquals(9, statuses.count { it == HttpStatusCode.Unauthorized }, statuses.toString())
        assertEquals(before + 1, activeTokens(a.id))
    }

    @Test
    fun `A2 티켓 발급은 사용자당 1분 10개, 넘으면 429`() = testApplication {
        val clock = MutableClock()
        configureApiTestApp(clock = clock)
        val a = TestUser.create("에이")
        repeat(10) { assertEquals(HttpStatusCode.Created, client.ticket(a).status) }
        val over = client.ticket(a)
        assertEquals(HttpStatusCode.TooManyRequests, over.status)
        assertStandardError(over.bodyAsText(), "RATE_LIMITED")
        clock.now = clock.now.plus(Duration.ofSeconds(61))
        assertEquals(HttpStatusCode.Created, client.ticket(a).status)
    }

    @Test
    fun `A3 PAT로 T1·T2·T4·작업공간은 401, JWT로 mcp는 401`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pat = TestPat.insert(a.id)
        for ((method, path) in listOf(
            HttpMethod.Post to "/api/v1/mcp/tokens",
            HttpMethod.Get to "/api/v1/mcp/tokens",
            HttpMethod.Post to "/api/v1/mcp/setup-tickets",
            HttpMethod.Get to "/api/v1/projects"
        )) {
            val res = client.request(path) {
                this.method = method
                header(HttpHeaders.Authorization, "Bearer $pat")
                if (method == HttpMethod.Post) setBody(TextContent("{\"name\":\"x\"}", ContentType.Application.Json))
            }
            assertEquals(HttpStatusCode.Unauthorized, res.status, "$method $path")
            assertStandardError(res.bodyAsText(), "UNAUTHORIZED")
        }
        assertEquals(1, activeTokens(a.id), "PAT로 토큰이 늘지 않았다")

        val jwt = client.post("/mcp") {
            header(HttpHeaders.Authorization, a.bearer)
            setBody(TextContent(Mcp.request("ping").toString(), ContentType.Application.Json))
        }
        assertEquals(HttpStatusCode.Unauthorized, jwt.status)
        assertStandardError(jwt.bodyAsText(), "UNAUTHORIZED")
        val none = client.post("/mcp") { setBody(TextContent("{}", ContentType.Application.Json)) }
        assertEquals(HttpStatusCode.Unauthorized, none.status)
    }

    @Test
    fun `A4 토큰·티켓 원문은 로그에 남지 않는다`() = testApplication {
        val root = LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME) as Logger
        val appender = ListAppender<ILoggingEvent>().apply { start() }
        root.addAppender(appender)
        try {
            configureApiTestApp()
            val a = TestUser.create("에이")
            val created = Ws.body(client.createToken(a).bodyAsText()).getValue("token").jsonPrimitive.content
            val ticket = Ws.body(client.ticket(a).bodyAsText()).getValue("ticket").jsonPrimitive.content
            val redeemed = Ws.body(client.redeem(ticket).bodyAsText()).getValue("token").jsonPrimitive.content
            client.redeem(ticket) // 재사용 401
            client.listProjectsWith(created)
            client.listProjectsWith(redeemed)
            client.listProjectsWith("dyh_pat_" + "Z".repeat(43)) // 없는 토큰 401

            val logs = appender.list.joinToString("\n") { it.formattedMessage + (it.throwableProxy?.message ?: "") }
            assertTrue(logs.contains("/mcp"), "요청 줄 로그는 있어야 검사가 의미 있다")
            for (secret in listOf(created, ticket, redeemed)) {
                assertFalse(logs.contains(secret), "로그에 원문: ${secret.take(12)}…")
                assertFalse(logs.contains(secret.substring(8)), "로그에 원문 본체: ${secret.take(12)}…")
            }
        } finally {
            root.detachAppender(appender)
        }
    }
}
