// F6-2 명세 §7 A1~A4 — 토큰 T1~T3·티켓 T4~T5·인증 범위·로그 누출
package dyh.mcp

import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import dyh.auth.PatTokens
import dyh.db.DatabaseFactory
import dyh.mcp.Mcp.mcp
import dyh.mcp.Mcp.tool
import dyh.support.MutableClock
import dyh.support.TestDb
import dyh.support.TestMember
import dyh.support.TestPat
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.createProject
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import dyh.workspace.FrameContent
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
import org.flywaydb.core.Flyway
import org.jetbrains.exposed.sql.transactions.transaction
import org.junit.jupiter.api.BeforeEach
import org.slf4j.LoggerFactory
import java.sql.DriverManager
import java.time.Duration
import java.util.HexFormat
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

    private suspend fun HttpResponse.json(expected: HttpStatusCode = HttpStatusCode.OK): JsonObject {
        val body = bodyAsText()
        assertEquals(expected, status, if (status == HttpStatusCode.Created) "민감 응답" else body)
        assertEquals("no-store", headers[HttpHeaders.CacheControl])
        return Ws.body(body)
    }

    private fun JsonObject.string(key: String) = getValue(key).jsonPrimitive.content

    @Test
    fun `F9-1a V5 fixture and legacy account credentials survive V6`() = testApplication {
        val base = TestDb.config
        val dbName = "dyh_v6_" + UUID.randomUUID().toString().replace("-", "")
        DriverManager.getConnection(base.jdbcUrl, base.username, base.password).use { conn ->
            conn.createStatement().use { it.execute("CREATE DATABASE $dbName") }
        }
        val config = base.copy(jdbcUrl = base.jdbcUrl.substringBeforeLast('/') + "/" + dbName)
        val clock = MutableClock()
        val owner = TestUser(UUID.randomUUID(), "legacy")
        val pid = UUID.randomUUID()
        val did = UUID.randomUUID()
        val tokenId = UUID.randomUUID()
        val (legacyPat, patHash) = PatTokens.generate()
        val legacyTicket = "dyh_tkt_" + PatTokens.generate().first.removePrefix(PatTokens.PREFIX)
        val ticketHash = PatTokens.hash(legacyTicket)
        fun hex(bytes: ByteArray) = HexFormat.of().formatHex(bytes)

        DatabaseFactory.createDataSource(config).use { ds ->
            Flyway.configure().dataSource(ds).schemas(DatabaseFactory.SCHEMA).target("5").load().migrate()
            DriverManager.getConnection(config.jdbcUrl, config.username, config.password).use { conn ->
                conn.createStatement().use { sql ->
                    sql.execute("SET search_path TO dyh")
                    sql.execute("INSERT INTO users(id,display_name) VALUES ('${owner.id}','legacy')")
                    sql.execute("INSERT INTO projects(id,name) VALUES ('$pid','기존 프로젝트')")
                    sql.execute("INSERT INTO project_members(project_id,user_id,role) VALUES ('$pid','${owner.id}','owner')")
                    sql.execute("""
                        INSERT INTO documents(project_id,id,file_key,title,kind,variants_json,revision,created_at,updated_at,source)
                        VALUES ('$pid','$did','legacy-$did','기존 시안','single','[]',2,now(),now(),'user')
                    """.trimIndent())
                    sql.execute("""
                        UPDATE projects SET document_id = '$did', document_kind = 'single',
                            document_updated_at = now(), document_source = 'user' WHERE id = '$pid'
                    """.trimIndent())
                    val content = FrameContent.gzip(FrameContent.encode(Ws.content("a".repeat(64))))
                    sql.execute("""
                        INSERT INTO frames(project_id,document_id,variant_id,state_id,position,kind,content,content_bytes,revision,updated_at,source)
                        VALUES ('$pid','$did','single','default',0,'screen',decode('${hex(content)}','hex'),${content.size},2,now(),'user')
                    """.trimIndent())
                    sql.execute("""
                        INSERT INTO frame_history(project_id,document_id,variant_id,state_id,revision,content,content_bytes,created_at,source)
                        VALUES ('$pid','$did','single','default',1,decode('${hex(content)}','hex'),${content.size},now(),'ai')
                    """.trimIndent())
                    sql.execute("""
                        INSERT INTO personal_access_tokens(id,user_id,name,token_hash,token_hint)
                        VALUES ('$tokenId','${owner.id}','legacy',decode('${hex(patHash)}','hex'),'${legacyPat.substring(8, 12)}')
                    """.trimIndent())
                    sql.execute("""
                        INSERT INTO setup_tickets(ticket_hash,user_id,created_at,expires_at)
                        VALUES (decode('${hex(ticketHash)}','hex'),'${owner.id}','${clock.now}','${clock.now.plusSeconds(300)}')
                    """.trimIndent())
                    fun snapshot() = listOf("projects", "documents", "frames", "frame_history", "personal_access_tokens", "setup_tickets")
                        .map { table ->
                            val row = if (table == "setup_tickets") "to_jsonb(t) - 'connection_id' - 'project_id'" else "to_jsonb(t)"
                            sql.executeQuery("SELECT $row FROM $table t").use { rs ->
                                assertTrue(rs.next())
                                rs.getString(1).also { assertFalse(rs.next()) }
                            }
                        }
                    val before = snapshot()
                    assertEquals(1, Flyway.configure().dataSource(ds).schemas(DatabaseFactory.SCHEMA).target("6").load().migrate().migrationsExecuted)
                    assertEquals(before, snapshot())
                    sql.executeQuery("SELECT connection_id, project_id FROM setup_tickets").use { rs ->
                        assertTrue(rs.next())
                        assertNull(rs.getObject(1))
                        assertNull(rs.getObject(2))
                    }
                    sql.executeQuery("SELECT to_regclass('dyh.agent_connections'), to_regclass('public.agent_connections')").use { rs ->
                        assertTrue(rs.next())
                        assertNotNull(rs.getObject(1))
                        assertNull(rs.getObject(2))
                    }
                    // V6에서 이미 FK가 NULL인 기존 프로젝트 티켓·연결에도 최초 생성 권한이 생기지 않는다.
                    val oldUser = UUID.randomUUID()
                    val oldToken = UUID.randomUUID()
                    val oldConnection = UUID.randomUUID()
                    sql.execute("INSERT INTO users(id) VALUES ('$oldUser')")
                    sql.execute("""INSERT INTO personal_access_tokens(id,user_id,name,token_hash,token_hint,scope)
                        VALUES ('$oldToken','$oldUser','old',decode(repeat('ab',32),'hex'),'ABCD','mcp_project')""")
                    sql.execute("""INSERT INTO agent_connections(id,user_id,token_id,mode,bound_at)
                        VALUES ('$oldConnection','$oldUser','$oldToken','existing',now())""")
                    sql.execute("""INSERT INTO setup_tickets(ticket_hash,user_id,connection_id,expires_at)
                        VALUES (decode(repeat('cd',32),'hex'),'$oldUser','$oldConnection',now())""")
                    assertEquals(3, DatabaseFactory.migrate(ds).migrationsExecuted) // V7~V9
                    sql.executeQuery("SELECT version FROM project_members WHERE project_id='$pid' AND user_id='${owner.id}'").use { rs ->
                        assertTrue(rs.next())
                        assertNotNull(rs.getObject(1, UUID::class.java))
                    }
                    sql.executeQuery("""SELECT c.created_at=c.bound_at AS preserved,s.project_mode,c.project_id
                        FROM agent_connections c JOIN setup_tickets s ON s.connection_id=c.id WHERE c.id='$oldConnection'""").use { rs ->
                        assertTrue(rs.next())
                        assertTrue(rs.getBoolean("preserved"))
                        assertEquals("existing",rs.getString("project_mode"))
                        assertNull(rs.getObject("project_id"))
                    }

                }
            }
        }

        configureApiTestApp(dbConfig = config, clock = clock)
        val (isError, result) = client.tool(legacyPat, "list_projects", buildJsonObject {})
        assertFalse(isError)
        assertEquals(pid.toString(), result.getValue("projects").jsonArray.single().jsonObject.string("id"))
        val redeemed = client.redeem(legacyTicket).json(HttpStatusCode.Created)
        assertEquals(setOf("token", "tokenId", "name", "mcpUrl"), redeemed.keys)
        assertEquals(HttpStatusCode.OK, client.listProjectsWith(redeemed.string("token")).status)
        assertEquals(HttpStatusCode.Unauthorized, client.redeem(legacyTicket).status)
        val accountTokens = client.call(HttpMethod.Get, "/api/v1/mcp/tokens", owner).json().getValue("tokens").jsonArray
        assertEquals(setOf(tokenId.toString(), redeemed.string("tokenId")), accountTokens.map { it.jsonObject.string("id") }.toSet())
        assertEquals(setOf("id", "name", "tokenHint", "createdAt", "lastUsedAt"), accountTokens.first().jsonObject.keys)
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/$tokenId", owner).status)
        assertEquals(HttpStatusCode.Unauthorized, client.listProjectsWith(legacyPat).status)
    }

    @Test
    fun `F9-1a project ticket lifecycle isolates accounts and atomically consumes and revokes`() {
        verifyProjectConnectionLifecycle()
        testApplication {
            configureApiTestApp(dbConfig = null)
            val owner = TestUser(UUID.randomUUID(), "owner")
            val project = client.call(HttpMethod.Get, "/api/v1/mcp/project-connections", owner)
            assertEquals(HttpStatusCode.ServiceUnavailable, project.status)
            assertEquals("no-store", project.headers[HttpHeaders.CacheControl])
            assertStandardError(project.bodyAsText(), "SERVICE_UNAVAILABLE")
            val redeem = client.redeem("dyh_ptkt_" + "A".repeat(43))
            assertEquals(HttpStatusCode.ServiceUnavailable, redeem.status)
            assertStandardError(redeem.bodyAsText(), "SERVICE_UNAVAILABLE")
            val legacy = client.call(HttpMethod.Get, "/api/v1/mcp/tokens", owner)
            assertEquals(HttpStatusCode.ServiceUnavailable, legacy.status)
            assertStandardError(legacy.bodyAsText(), "SERVER_MISCONFIGURED")
        }
    }

    @Test
    fun `F9-2 new connection confirms without creating a project and can be revoked`() = testApplication {
        configureApiTestApp()
        val owner = TestUser.create("owner")
        val stranger = TestUser.create("other")
        val tickets = "/api/v1/mcp/project-setup-tickets"
        val issued = client.call(HttpMethod.Post, tickets, owner, buildJsonObject {
            put("mode", "new")
            put("projectName", "첫 시안")
        }).json(HttpStatusCode.Created)
        val id = issued.string("connectionId")
        suspend fun status() = client.call(HttpMethod.Get, "$tickets/$id", owner).json()
        assertEquals("pending", status().string("state"))
        val token = client.redeem(issued.string("ticket")).json(HttpStatusCode.Created)
        assertEquals("awaiting_client", status().string("state"))
        val pat = token.string("token")
        val (failed, context) = client.tool(pat, "get_project_context", buildJsonObject {})
        assertFalse(failed)
        assertEquals("unprovisioned", context.string("state"))
        assertEquals(id, context.string("connectionId"))
        assertEquals("첫 시안", context.string("projectName"))
        assertEquals(JsonNull, context.getValue("projectId"))
        val connected = status()
        assertEquals("connected", connected.string("state"))
        assertEquals(JsonNull, connected.getValue("connection").jsonObject.getValue("boundAt"))
        assertEquals(JsonNull, connected.getValue("connection").jsonObject.getValue("role"))
        val files = client.tool(pat, "list_design_files", buildJsonObject {})
        assertEquals(JsonArray(emptyList()), files.second.getValue("documents"))
        assertEquals(0L, Ws.count("SELECT count(*) FROM projects"))
        assertEquals(HttpStatusCode.NotFound, client.call(HttpMethod.Get, "$tickets/$id", stranger).status)
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/" + token.string("tokenId"), owner).status)
        assertEquals("revoked", status().string("state"))
    }

    @Test
    fun `DEF-039 A3 활성 9개 상태에서 다른 프로젝트 티켓 2건 병렬 교환 상한 직렬화와 삽입 실패 롤백`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("owner")
        val pid = client.createProject(a, name = "상한·롤백 검증")
        val tickets = "/api/v1/mcp/project-setup-tickets"
        suspend fun issue() = client.call(HttpMethod.Post, tickets, a, buildJsonObject {
            put("mode", "existing")
            put("projectId", pid.toString())
        }).json(HttpStatusCode.Created)

        repeat(9) { assertEquals(HttpStatusCode.Created, client.createToken(a, "acc-$it").status) }
        val first = issue()
        val second = issue()
        val race = coroutineScope {
            listOf(first, second).map { t -> async { t to client.redeem(t.string("ticket"), "Codex") } }.awaitAll()
        }
        assertEquals(1, race.count { it.second.status == HttpStatusCode.Created })
        assertEquals(1, race.count { it.second.status == HttpStatusCode.Conflict })
        val loser = race.single { it.second.status == HttpStatusCode.Conflict }
        val limitErr = assertStandardError(loser.second.bodyAsText(), "TOKEN_LIMIT")
        assertEquals(10, limitErr.getValue("detail").jsonObject.getValue("limit").jsonPrimitive.int)
        assertEquals(10, activeTokens(a.id))
        assertEquals(1L, Ws.count("SELECT count(*) FROM agent_connections WHERE user_id = '${a.id}'"))
        val loserId = loser.first.string("connectionId")
        assertEquals(1L, Ws.count("SELECT count(*) FROM setup_tickets WHERE connection_id = '$loserId' AND used_at IS NULL"))

        // 계정용 토큰 2개를 폐기해 8개로 줄인 뒤, 아까 막힌 티켓은 아직 소비되지 않아 정상 교환(9개)된다
        val listed = client.call(HttpMethod.Get, "/api/v1/mcp/tokens", a).json().getValue("tokens").jsonArray
        for (idx in 0..1) {
            val id = listed[idx].jsonObject.string("id")
            assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/$id", a).status)
        }
        assertEquals(HttpStatusCode.Created, client.redeem(loser.first.string("ticket"), "Cursor").status)
        assertEquals(9, activeTokens(a.id))
        assertEquals(2L, Ws.count("SELECT count(*) FROM agent_connections WHERE user_id = '${a.id}'"))

        // agent_connections INSERT 강제 실패 시 setup_tickets 소비와 PAT 삽입까지 원자적으로 롤백된다
        val third = issue()
        val thirdId = third.string("connectionId")
        val thirdRaw = third.string("ticket")
        transaction(TestDb.database) {
            exec("CREATE FUNCTION fail_conn_insert() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''forced connection failure''; END'")
            exec("CREATE TRIGGER trg_fail_conn BEFORE INSERT ON agent_connections FOR EACH ROW EXECUTE FUNCTION fail_conn_insert()")
        }
        try {
            val failed = client.redeem(thirdRaw, "Claude Code")
            assertEquals(HttpStatusCode.InternalServerError, failed.status)
            val errText = failed.bodyAsText()
            assertStandardError(errText, "INTERNAL_ERROR")
            assertFalse(thirdRaw in errText)
            assertEquals(9, activeTokens(a.id))
            assertEquals(2L, Ws.count("SELECT count(*) FROM agent_connections WHERE user_id = '${a.id}'"))
            assertEquals(1L, Ws.count("SELECT count(*) FROM setup_tickets WHERE connection_id = '$thirdId' AND used_at IS NULL"))
        } finally {
            transaction(TestDb.database) { exec("DROP FUNCTION fail_conn_insert() CASCADE") }
        }
        val retried = client.redeem(thirdRaw, "Claude Code").json(HttpStatusCode.Created)
        assertEquals(thirdId, retried.string("connectionId"))
        assertEquals(10, activeTokens(a.id))
        assertEquals(3L, Ws.count("SELECT count(*) FROM agent_connections WHERE user_id = '${a.id}'"))
    }

    private fun verifyProjectConnectionLifecycle() = testApplication {
        val clock = MutableClock()
        configureApiTestApp(clock = clock)
        val a = TestUser.create("owner")
        val b = TestUser.create("editor")
        val viewer = TestUser.create("viewer")
        val outsider = TestUser.create("outsider")
        val pid = client.createProject(a, name = "연결 대상")
        TestMember.insert(pid, b.id, "editor")
        TestMember.insert(pid, viewer.id, "viewer")
        val root = "/api/v1/mcp"
        val tickets = "$root/project-setup-tickets"
        val list = "$root/project-connections"
        fun payload(id: UUID) = buildJsonObject { put("mode", "existing"); put("projectId", id.toString()) }
        suspend fun issue(user: TestUser = a, id: UUID = pid) = client.call(HttpMethod.Post, tickets, user, payload(id))
        suspend fun status(id: String, user: TestUser = a) = client.call(HttpMethod.Get, "$tickets/$id", user)
        suspend fun connections(user: TestUser = a) =
            client.call(HttpMethod.Get, list, user).json().getValue("connections").jsonArray
        fun execute(sql: String) = transaction(TestDb.database) { exec(sql) }
        suspend fun HttpResponse.error(status: HttpStatusCode, code: String): String {
            val body = bodyAsText()
            assertEquals(status, this.status)
            assertEquals("no-store", headers[HttpHeaders.CacheControl])
            assertStandardError(body, code)
            return body
        }

        val bad = JsonObject(payload(pid) + ("userId" to JsonPrimitive(b.id.toString())))
        client.call(HttpMethod.Post, tickets, a, bad).error(HttpStatusCode.BadRequest, "INVALID_INPUT")
        status("not-a-uuid").error(HttpStatusCode.BadRequest, "INVALID_INPUT")
        issue(viewer).error(HttpStatusCode.Forbidden, "READ_ONLY")
        assertEquals(
            issue(a, UUID.randomUUID()).error(HttpStatusCode.NotFound, "NOT_FOUND"),
            issue(outsider).error(HttpStatusCode.NotFound, "NOT_FOUND")
        )
        assertEquals(0L, Ws.count("SELECT count(*) FROM setup_tickets"))

        val issued = issue().json(HttpStatusCode.Created)
        assertEquals(setOf("ticket", "expiresAt", "mcpUrl", "skillUrl", "connectionId"), issued.keys)
        val raw = issued.string("ticket")
        val id = issued.string("connectionId")
        assertTrue(Regex("dyh_ptkt_[A-Za-z0-9_-]{43}").matches(raw))
        assertEquals("http://localhost/mcp", issued.string("mcpUrl"))
        assertEquals("http://localhost/SKILL.md", issued.string("skillUrl"))
        assertEquals(clock.now.plusSeconds(300).toString(), issued.string("expiresAt"))
        val invalidRedeem = client.post("$root/setup-tickets/redeem") {
            val body = buildJsonObject {
                put("ticket", raw)
                put("clientName", "Codex")
                put(raw, "extra")
            }
            setBody(TextContent(body.toString(), ContentType.Application.Json))
        }.error(HttpStatusCode.BadRequest, "INVALID_INPUT")
        assertFalse(raw in invalidRedeem)
        val hashHex = HexFormat.of().formatHex(PatTokens.hash(raw))
        assertEquals(1L, Ws.count("""
            SELECT count(*) FROM setup_tickets
            WHERE connection_id = '$id' AND ticket_hash = decode('$hashHex', 'hex') AND used_at IS NULL
        """.trimIndent()))
        val pending = status(id).json()
        assertEquals("pending", pending.string("state"))
        assertEquals(JsonNull, pending.getValue("connection"))
        assertEquals(0, activeTokens(a.id))
        assertTrue(connections().isEmpty())
        assertEquals(
            status(UUID.randomUUID().toString(), b).error(HttpStatusCode.NotFound, "NOT_FOUND"),
            status(id, b).error(HttpStatusCode.NotFound, "NOT_FOUND")
        )

        val editorTicket = issue(b).json(HttpStatusCode.Created)
        val editorId = editorTicket.string("connectionId")
        assertNotEquals(id, editorId)
        execute("UPDATE project_members SET role = 'viewer' WHERE project_id = '$pid' AND user_id = '${b.id}'")
        assertEquals("unavailable", status(editorId, b).json().string("state"))
        client.redeem(editorTicket.string("ticket")).error(HttpStatusCode.Forbidden, "READ_ONLY")
        assertEquals(1L, Ws.count("SELECT count(*) FROM setup_tickets WHERE connection_id = '$editorId' AND used_at IS NULL"))
        assertEquals(0, activeTokens(b.id))
        execute("UPDATE project_members SET role = 'editor' WHERE project_id = '$pid' AND user_id = '${b.id}'")
        val editorToken = client.redeem(editorTicket.string("ticket")).json(HttpStatusCode.Created)
        assertEquals(editorId, editorToken.string("connectionId"))
        execute("UPDATE project_members SET role = 'viewer' WHERE project_id = '$pid' AND user_id = '${b.id}'")
        assertEquals("awaiting_client", status(editorId, b).json().string("state"))
        execute("DELETE FROM personal_access_tokens WHERE id = '${editorToken.string("tokenId")}'")
        assertTrue(connections(b).isEmpty())
        assertEquals("revoked", status(editorId, b).json().string("state"))

        repeat(9) { assertEquals(HttpStatusCode.Created, client.createToken(a, "account-$it").status) }
        val race = coroutineScope { List(4) { async { client.redeem(raw, "  Codex  ") } }.awaitAll() }
        val winner = race.single { it.status == HttpStatusCode.Created }.json(HttpStatusCode.Created)
        for (loser in race.filter { it.status != HttpStatusCode.Created }) {
            loser.error(HttpStatusCode.Unauthorized, "INVALID_TICKET")
        }
        assertEquals(setOf("token", "tokenId", "name", "mcpUrl", "connectionId"), winner.keys)
        val pat = winner.string("token")
        val tokenId = winner.string("tokenId")
        assertEquals(id, winner.string("connectionId"))
        assertTrue(Regex("dyh_ppat_[A-Za-z0-9_-]{43}").matches(pat))
        assertFalse(TokenService.isWellFormedTicket(raw))
        assertFalse(PatTokens.isWellFormed(pat))
        val patHash = HexFormat.of().formatHex(PatTokens.hash(pat))
        assertEquals(1L, Ws.count("SELECT count(*) FROM personal_access_tokens WHERE id = '$tokenId' AND scope = 'mcp_project' AND token_hash = decode('$patHash', 'hex')"))
        assertEquals(10, activeTokens(a.id))
        assertEquals(1L, Ws.count("SELECT count(*) FROM agent_connections"))
        for (path in listOf("/api/v1/me", tickets, list, "$root/tokens")) {
            val result = client.request(path) {
                method = if (path == tickets) HttpMethod.Post else HttpMethod.Get
                header(HttpHeaders.Authorization, "Bearer $pat")
                if (method == HttpMethod.Post) setBody(TextContent(payload(pid).toString(), ContentType.Application.Json))
            }
            result.error(HttpStatusCode.Unauthorized, "UNAUTHORIZED")
        }
        val accountList = client.call(HttpMethod.Get, "$root/tokens", a).json().getValue("tokens").jsonArray
        assertEquals(9, accountList.size)
        assertTrue(accountList.none { it.jsonObject.string("id") == tokenId })

        val blocked = issue().json(HttpStatusCode.Created)
        val blockedId = blocked.string("connectionId")
        client.redeem(blocked.string("ticket")).error(HttpStatusCode.Conflict, "TOKEN_LIMIT")
        assertEquals(1L, Ws.count("SELECT count(*) FROM setup_tickets WHERE connection_id = '$blockedId' AND used_at IS NULL"))
        assertEquals(1L, Ws.count("SELECT count(*) FROM agent_connections"))

        val awaiting = status(id).json()
        assertEquals("awaiting_client", awaiting.string("state"))
        val connection = awaiting.getValue("connection").jsonObject
        assertEquals(buildJsonObject {
            put("connectionId", id)
            put("tokenId", tokenId)
            put("name", "Codex")
            put("state", "bound")
            put("projectId", pid.toString())
            put("projectName", "연결 대상")
            put("role", "owner")
            put("createdAt", clock.now.toString())
            put("boundAt", clock.now.toString())
            put("connectedAt", JsonNull)
            put("lastUsedAt", JsonNull)
        }, connection)
        assertEquals(connection, connections().single())
        val oldTool = client.listProjectsWith(pat).json()
        assertEquals(-32602, oldTool.getValue("error").jsonObject.getValue("code").jsonPrimitive.int)

        assertTrue(connections(b).isEmpty())
        assertTrue(listOf(raw, pat, hashHex, patHash).none { it in awaiting.toString() })
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "$root/tokens/$tokenId", b).status)
        assertEquals("awaiting_client", status(id).json().string("state"))

        repeat(8) { assertEquals(HttpStatusCode.Created, client.ticket(a).status) }
        issue().error(HttpStatusCode.TooManyRequests, "RATE_LIMITED")
        client.ticket(a).error(HttpStatusCode.TooManyRequests, "RATE_LIMITED")
        assertEquals(10L, Ws.count("SELECT count(*) FROM setup_tickets WHERE user_id = '${a.id}'"))

        clock.now = clock.now.plusSeconds(300)
        assertEquals("expired", status(blockedId).json().string("state"))
        client.redeem(blocked.string("ticket")).error(HttpStatusCode.Unauthorized, "INVALID_TICKET")
        assertEquals("awaiting_client", status(id).json().string("state"))
        val (contextError, context) = client.tool(pat, "get_project_context", buildJsonObject {})
        assertFalse(contextError)
        assertEquals(id, context.string("connectionId"))
        assertEquals("connected", status(id).json().string("state"))
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "/api/v1/projects/$pid", a).status)
        val unavailable = status(id).json()
        assertEquals("unavailable", unavailable.string("state"))
        assertEquals(JsonNull, unavailable.getValue("connection").jsonObject.getValue("projectId"))
        assertEquals(JsonNull, unavailable.getValue("connection").jsonObject.getValue("projectName"))
        assertEquals(unavailable.getValue("connection"), connections().single())

        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "$root/tokens/$tokenId", a).status)
        val revokedAt = clock.now
        val revokedWithTicket = status(id).json()
        assertEquals("revoked", revokedWithTicket.string("state"))
        assertEquals(issued.string("expiresAt"), revokedWithTicket.string("expiresAt"))
        clock.now = clock.now.plusSeconds(86_401)
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "$root/tokens/$tokenId", a).status)
        assertEquals(1L, Ws.count("""
            SELECT count(*) FROM agent_connections c JOIN personal_access_tokens t ON c.token_id = t.id
            WHERE c.id = '$id' AND c.revoked_at = '$revokedAt' AND t.revoked_at = c.revoked_at
        """.trimIndent()))
        assertTrue(connections().isEmpty())
        assertEquals(HttpStatusCode.Created, client.ticket(a).status)
        val revoked = status(id).json()
        assertEquals("revoked", revoked.string("state"))
        assertEquals(JsonNull, revoked.getValue("expiresAt"))
        assertEquals(JsonNull, revoked.getValue("connection"))
        status(blockedId).error(HttpStatusCode.NotFound, "NOT_FOUND")
    }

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
