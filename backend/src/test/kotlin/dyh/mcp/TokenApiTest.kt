// F6-2 명세 §7 A1~A4 — 토큰 T1~T3·인증 범위·로그 누출, MCP-2 §7.1 B2·B3·B4·B16 — 단일 서버 전환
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
                    assertEquals(3, Flyway.configure().dataSource(ds).schemas(DatabaseFactory.SCHEMA).target("9").load().migrate().migrationsExecuted) // V7~V9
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
                    assertEquals(1, DatabaseFactory.migrate(ds).migrationsExecuted) // V10: 계정 PAT만 남는다
                }
            }
        }

        configureApiTestApp(dbConfig = config, clock = clock)
        val (isError, result) = client.tool(legacyPat, "list_projects", buildJsonObject {})
        assertFalse(isError)
        assertEquals(pid.toString(), result.getValue("projects").jsonArray.single().jsonObject.string("id"))
        val accountTokens = client.call(HttpMethod.Get, "/api/v1/mcp/tokens", owner).json().getValue("tokens").jsonArray
        assertEquals(setOf(tokenId.toString()), accountTokens.map { it.jsonObject.string("id") }.toSet())
        assertEquals(setOf("id", "name", "tokenHint", "createdAt", "lastUsedAt"), accountTokens.first().jsonObject.keys)
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/$tokenId", owner).status)
        assertEquals(HttpStatusCode.Unauthorized, client.listProjectsWith(legacyPat).status)
    }

    @Test
    fun `B4 V9 상태의 프로젝트 토큰·연결·티켓·게시 작업은 V10에서 지워지고 계정 토큰은 남는다`() {
        val base = TestDb.config
        val dbName = "dyh_v10_" + UUID.randomUUID().toString().replace("-", "")
        DriverManager.getConnection(base.jdbcUrl, base.username, base.password).use { conn ->
            conn.createStatement().use { it.execute("CREATE DATABASE $dbName") }
        }
        val config = base.copy(jdbcUrl = base.jdbcUrl.substringBeforeLast('/') + "/" + dbName)
        val user = UUID.randomUUID()
        val pid = UUID.randomUUID()
        val accountToken = UUID.randomUUID()
        val projectToken = UUID.randomUUID()
        val connection = UUID.randomUUID()
        val usedAt = "2026-12-01T00:00:00Z"
        DatabaseFactory.createDataSource(config).use { ds ->
            Flyway.configure().dataSource(ds).schemas(DatabaseFactory.SCHEMA).target("9").load().migrate()
            DriverManager.getConnection(config.jdbcUrl, config.username, config.password).use { conn ->
                conn.createStatement().use { sql ->
                    sql.execute("SET search_path TO dyh")
                    sql.execute("INSERT INTO users(id,display_name) VALUES ('$user','v9')")
                    sql.execute("INSERT INTO projects(id,name) VALUES ('$pid','기존')")
                    sql.execute("INSERT INTO project_members(project_id,user_id,role) VALUES ('$pid','$user','owner')")
                    sql.execute("""INSERT INTO personal_access_tokens(id,user_id,name,token_hash,token_hint,scope,last_used_at)
                        VALUES ('$accountToken','$user','계정',decode(repeat('aa',32),'hex'),'AAAA','mcp','$usedAt')""")
                    sql.execute("""INSERT INTO personal_access_tokens(id,user_id,name,token_hash,token_hint,scope)
                        VALUES ('$projectToken','$user','프로젝트',decode(repeat('bb',32),'hex'),'BBBB','mcp_project')""")
                    sql.execute("""INSERT INTO agent_connections(id,user_id,token_id,mode,project_id,bound_at,created_at)
                        VALUES ('$connection','$user','$projectToken','existing','$pid',now(),now())""")
                    sql.execute("""INSERT INTO setup_tickets(ticket_hash,user_id,expires_at)
                        VALUES (decode(repeat('cc',32),'hex'),'$user',now())""")
                    sql.execute("""INSERT INTO setup_tickets(ticket_hash,user_id,expires_at,connection_id,project_id,project_mode)
                        VALUES (decode(repeat('dd',32),'hex'),'$user',now(),'$connection','$pid','existing')""")
                    sql.execute("""INSERT INTO agent_publish_jobs(connection_id,operation_id,user_id,request_hash,state,payload)
                        VALUES ('$connection','${UUID.randomUUID()}','$user',decode(repeat('ee',32),'hex'),'queued','{}'::jsonb)""")

                    assertEquals(1, DatabaseFactory.migrate(ds).migrationsExecuted) // V10

                    fun one(query: String): String = sql.executeQuery(query).use { rs ->
                        assertTrue(rs.next(), query)
                        rs.getString(1).also { assertFalse(rs.next(), query) }
                    }
                    assertEquals("$accountToken|mcp|true", one(
                        "SELECT id || '|' || scope || '|' || (last_used_at = '$usedAt') FROM personal_access_tokens"
                    ))
                    for (gone in listOf("agent_connections", "setup_tickets")) {
                        assertEquals("", one("SELECT coalesce(to_regclass('dyh.$gone')::text, '')"), gone)
                    }
                    assertEquals("0", one("SELECT count(*) FROM agent_publish_jobs"))
                    assertEquals(
                        "user_id,operation_id",
                        one("""SELECT string_agg(a.attname, ',' ORDER BY k.ord) FROM pg_constraint c
                            CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                            WHERE c.conrelid = 'dyh.agent_publish_jobs'::regclass AND c.contype = 'p'""")
                    )
                    val rejected = assertFailsWith<java.sql.SQLException> {
                        sql.execute("""INSERT INTO personal_access_tokens(id,user_id,name,token_hash,token_hint,scope)
                            VALUES ('${UUID.randomUUID()}','$user','x',decode(repeat('ff',32),'hex'),'FFFF','mcp_project')""")
                    }
                    assertEquals("23514", rejected.sqlState, "scope CHECK 위반")
                }
            }
        }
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
    fun `A1 활성 토큰 10개 상한은 409`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        repeat(10) { assertEquals(HttpStatusCode.Created, client.createToken(a, "t$it").status) }
        val over = client.createToken(a, "넘침")
        assertEquals(HttpStatusCode.Conflict, over.status)
        assertEquals(10, assertStandardError(over.bodyAsText(), "TOKEN_LIMIT").getValue("detail").jsonObject.getValue("limit").jsonPrimitive.int)

        val one = Ws.body(client.call(HttpMethod.Get, "/api/v1/mcp/tokens", a).bodyAsText()).getValue("tokens").jsonArray[0]
        client.call(HttpMethod.Delete, "/api/v1/mcp/tokens/" + one.jsonObject.getValue("id").jsonPrimitive.content, a)
        assertEquals(HttpStatusCode.Created, client.createToken(a, "빈자리").status, "폐기하면 다시 만들 수 있다")
        assertEquals(10, activeTokens(a.id))
    }

    @Test
    fun `B3 삭제한 티켓·프로젝트 연결 경로는 JWT로도 404`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val id = UUID.randomUUID()
        for ((method, path) in listOf(
            HttpMethod.Post to "/api/v1/mcp/setup-tickets",
            HttpMethod.Post to "/api/v1/mcp/setup-tickets/redeem",
            HttpMethod.Post to "/api/v1/mcp/project-setup-tickets",
            HttpMethod.Get to "/api/v1/mcp/project-setup-tickets/$id",
            HttpMethod.Get to "/api/v1/mcp/project-connections"
        )) {
            val body = if (method == HttpMethod.Post) buildJsonObject { put("mode", "new"); put("projectName", "x") } else null
            val res = client.call(method, path, a, body)
            assertEquals(HttpStatusCode.NotFound, res.status, "$method $path")
        }
        assertEquals(0, activeTokens(a.id), "삭제 경로로 토큰이 생기지 않았다")
    }

    @Test
    fun `B2 B16 이전 프로젝트 토큰 형식과 폐기·만료한 계정 토큰은 mcp에서 401 공통 에러`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val legacyProject = "dyh_ppat_" + PatTokens.generate().first.removePrefix(PatTokens.PREFIX)
        assertEquals(52, legacyProject.length)
        val revoked = TestPat.insert(a.id, revokedAt = java.time.Instant.now().minusSeconds(1))
        val expired = TestPat.insert(a.id, expiresAt = java.time.Instant.parse("2000-01-01T00:00:00Z"))
        for (pat in listOf(legacyProject, revoked, expired)) {
            val res = client.listProjectsWith(pat)
            assertEquals(HttpStatusCode.Unauthorized, res.status, pat.take(9))
            assertStandardError(res.bodyAsText(), "UNAUTHORIZED")
        }
        assertEquals(HttpStatusCode.OK, client.listProjectsWith(TestPat.insert(a.id)).status, "유효한 계정 PAT는 통과")
    }

    @Test
    fun `A3 PAT로 T1·T2·작업공간은 401, JWT로 mcp는 401`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pat = TestPat.insert(a.id)
        for ((method, path) in listOf(
            HttpMethod.Post to "/api/v1/mcp/tokens",
            HttpMethod.Get to "/api/v1/mcp/tokens",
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
    fun `A4 토큰 원문은 로그에 남지 않는다`() = testApplication {
        val root = LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME) as Logger
        val appender = ListAppender<ILoggingEvent>().apply { start() }
        root.addAppender(appender)
        try {
            configureApiTestApp()
            val a = TestUser.create("에이")
            val created = Ws.body(client.createToken(a).bodyAsText()).getValue("token").jsonPrimitive.content
            client.listProjectsWith(created)
            client.listProjectsWith("dyh_pat_" + "Z".repeat(43)) // 없는 토큰 401

            val logs = appender.list.joinToString("\n") { it.formattedMessage + (it.throwableProxy?.message ?: "") }
            assertTrue(logs.contains("/mcp"), "요청 줄 로그는 있어야 검사가 의미 있다")
            for (secret in listOf(created)) {
                assertFalse(logs.contains(secret), "로그에 원문: ${secret.take(12)}…")
                assertFalse(logs.contains(secret.substring(8)), "로그에 원문 본체: ${secret.take(12)}…")
            }
        } finally {
            root.detachAppender(appender)
        }
    }
}
