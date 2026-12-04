// F6-2 명세 §7 A5~A10 — MCP 프로토콜·도구(read_frame·update_frame)·AI 쓰기 검증·SKILL.md
package dyh.mcp

import dyh.mcp.Mcp.mcp
import dyh.mcp.Mcp.tool
import dyh.support.TestDb
import dyh.support.TestMember
import dyh.support.TestPat
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.createProject
import dyh.support.Ws.putAsset
import dyh.support.Ws.putDocument
import dyh.support.Ws.saveFrame
import dyh.support.configureApiTestApp
import dyh.workspace.FrameContent
import io.ktor.client.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.testing.*
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import java.util.Base64
import java.util.UUID
import kotlin.test.*

class McpApiTest {

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    /** 공용 픽스처 본문으로 만든 single 문서. 배경·이미지 자산을 올리고 {{BG}}·{{IMG}}를 실제 hex로 바꾼다 */
    private data class Setup(val pid: UUID, val did: UUID, val bg: String, val img: String, val base: JsonObject, val cases: JsonObject) {
        fun fill(e: JsonElement): JsonObject =
            Json.parseToJsonElement(e.toString().replace("{{BG}}", bg).replace("{{IMG}}", img)).jsonObject
    }

    private suspend fun HttpClient.setup(owner: TestUser): Setup {
        val pid = createProject(owner)
        val bgBytes = Ws.png("bg")
        val imgBytes = Ws.png("img")
        assertEquals(HttpStatusCode.Created, putAsset(owner, pid, bgBytes).status)
        assertEquals(HttpStatusCode.Created, putAsset(owner, pid, imgBytes).status)
        val cases = Mcp.fixture("frame-content/cases.json")
        val s = Setup(pid, UUID.randomUUID(), Ws.hex(bgBytes), Ws.hex(imgBytes), JsonObject(emptyMap()), cases)
        val base = s.fill(cases.getValue("base"))
        val res = putDocument(owner, pid, Ws.singleDoc(s.did, null, base))
        assertEquals(HttpStatusCode.OK, res.status, res.bodyAsText())
        return s.copy(base = base)
    }

    private fun update(s: Setup, base: Long, content: JsonObject, saveId: UUID = UUID.randomUUID()) = Mcp.frameArgs(s.pid, s.did) {
        put("baseRevision", base)
        put("saveId", saveId.toString())
        put("content", content)
    }

    @Test
    fun `A5 read_frame은 scene과 쓰기용 본문, update_frame은 source=ai 새 revision과 직전 user 본문 스냅샷`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pat = TestPat.insert(a.id)
        val s = client.setup(a)

        val (listErr, list) = client.tool(pat, "list_projects", JsonObject(emptyMap()))
        assertFalse(listErr)
        val project = list.getValue("projects").jsonArray.single().jsonObject
        assertEquals(s.did.toString(), project.getValue("documentId").jsonPrimitive.content)

        val (docErr, doc) = client.tool(pat, "get_document", buildJsonObject { put("projectId", s.pid.toString()) })
        assertFalse(docErr)
        assertEquals("single", doc.getValue("kind").jsonPrimitive.content)

        // user가 한 번 저장(rev2, 이력 rev1) — 10분 안·같은 사용자라도 AI 쓰기는 source가 달라 스냅샷
        val moved = s.fill(s.cases.getValue("valid").jsonArray[1].jsonObject.getValue("content"))
        assertEquals(HttpStatusCode.OK, client.saveFrame(a, s.pid, s.did, 1, UUID.randomUUID(), moved).status)
        val historyBefore = Ws.history(s.pid).size

        val (readErr, read) = client.tool(pat, "read_frame", Mcp.frameArgs(s.pid, s.did))
        assertFalse(readErr, read.toString())
        assertEquals(setOf("revision", "updatedAt", "source", "scene", "content"), read.keys)
        assertEquals(2, read.getValue("revision").jsonPrimitive.long)
        assertEquals("user", read.getValue("source").jsonPrimitive.content)
        assertEquals(moved, read.getValue("content"))
        val scene = read.getValue("scene").jsonObject
        assertEquals("drawyourhtml.scene/v1", scene.getValue("schema").jsonPrimitive.content)
        assertEquals(JsonNull, scene.getValue("image"))
        assertFalse("frame" in scene, "single 문서는 frame 키가 없다")
        val t1 = scene.getValue("nodes").jsonArray.first().jsonObject
        assertEquals("modified", t1.getValue("change").jsonObject.getValue("status").jsonPrimitive.content)

        // AI 쓰기
        val edited = s.fill(s.cases.getValue("valid").jsonArray[3].jsonObject.getValue("content"))
        val saveId = UUID.randomUUID()
        val (err, saved) = client.tool(pat, "update_frame", update(s, 2, edited, saveId))
        assertFalse(err, saved.toString())
        assertEquals(3, saved.getValue("revision").jsonPrimitive.long)
        assertEquals(setOf("revision", "updatedAt"), saved.keys)
        assertEquals(3, Ws.frameRevision(s.pid, s.did))
        assertEquals(edited.toString(), FrameContent.gunzip(Ws.frameContentGz(s.pid, s.did)))
        assertEquals(historyBefore + 1, Ws.history(s.pid).size, "직전 user 본문 스냅샷 +1")
        assertEquals(moved.toString(), FrameContent.gunzip(Ws.history(s.pid).last().second))

        // R6 요약·R17 이력 표시
        val r6 = Ws.body(client.call(HttpMethod.Get, "/api/v1/projects/${s.pid}/document", a).bodyAsText())
        assertEquals("ai", r6.getValue("frames").jsonArray[0].jsonObject.getValue("source").jsonPrimitive.content)
        val r17 = Ws.body(client.call(HttpMethod.Get, Ws.framePath(s.pid, s.did) + "/history", a).bodyAsText())
        assertEquals("ai", r17.getValue("current").jsonObject.getValue("source").jsonPrimitive.content)

        // 같은 saveId 재전송 = 재생(행 수·revision 불변)
        val snap = Ws.snapshot(s.pid)
        val (replayErr, replay) = client.tool(pat, "update_frame", update(s, 2, edited, saveId))
        assertFalse(replayErr)
        assertEquals(saved, replay)
        assertEquals(snap, Ws.snapshot(s.pid))

        // 낡은 base → 409 도구 오류, 무변경
        val (conflictErr, conflict) = client.tool(pat, "update_frame", update(s, 2, edited))
        assertTrue(conflictErr)
        assertEquals("REVISION_CONFLICT", Mcp.errorCode(conflict))
        assertEquals("ai", conflict.getValue("error").jsonObject.getValue("detail").jsonObject.getValue("source").jsonPrimitive.content)
        assertEquals(snap, Ws.snapshot(s.pid))
    }

    @Test
    fun `A6 위반 픽스처 20종은 400 detail-path 일치·무변경, 정상 10종은 저장된다`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pat = TestPat.insert(a.id)
        val s = client.setup(a)

        val invalid = s.cases.getValue("invalid").jsonArray.map { it.jsonObject }
        assertEquals(20, invalid.size)
        val snap = Ws.snapshot(s.pid)
        for (c in invalid) {
            val name = c.getValue("name").jsonPrimitive.content
            val (err, out) = client.tool(pat, "update_frame", update(s, 1, s.fill(c.getValue("content"))))
            assertTrue(err, "$name: 오류여야 한다")
            assertEquals("INVALID_INPUT", Mcp.errorCode(out), "$name: $out")
            assertEquals(c.getValue("path").jsonPrimitive.content, Mcp.errorPath(out), "$name: $out")
        }
        assertEquals(snap, Ws.snapshot(s.pid), "위반은 DB 무변경")

        val valid = s.cases.getValue("valid").jsonArray.map { it.jsonObject }
        assertEquals(10, valid.size)
        var rev = 1L
        for (c in valid) {
            val name = c.getValue("name").jsonPrimitive.content
            // 각 경우는 base 기준 변경이므로 사용자가 먼저 base로 되돌린다
            assertEquals(HttpStatusCode.OK, client.saveFrame(a, s.pid, s.did, rev, UUID.randomUUID(), s.base).status)
            rev++
            val content = s.fill(c.getValue("content"))
            val (err, out) = client.tool(pat, "update_frame", update(s, rev, content))
            assertFalse(err, "$name: $out")
            rev++
            assertEquals(content.toString(), FrameContent.gunzip(Ws.frameContentGz(s.pid, s.did)), name)
        }
    }

    @Test
    fun `A8 viewer PAT의 update_frame은 403, 남의·없는 프로젝트는 같은 404`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val viewer = TestUser.create("보기")
        val stranger = TestUser.create("남")
        val s = client.setup(a)
        TestMember.insert(s.pid, viewer.id, "viewer")
        val snap = Ws.snapshot(s.pid)

        // viewer: 읽기는 되고 쓰기는 검증보다 먼저 403(위반 본문이어도 403)
        val vp = TestPat.insert(viewer.id)
        assertFalse(client.tool(vp, "read_frame", Mcp.frameArgs(s.pid, s.did)).first)
        val bad = s.fill(s.cases.getValue("invalid").jsonArray[0].jsonObject.getValue("content"))
        val (vErr, vOut) = client.tool(vp, "update_frame", update(s, 1, bad))
        assertTrue(vErr)
        assertEquals("READ_ONLY", Mcp.errorCode(vOut))

        val sp = TestPat.insert(stranger.id)
        val (_, other) = client.tool(sp, "update_frame", update(s, 1, s.base))
        val missing = s.copy(pid = UUID.randomUUID())
        val (_, none) = client.tool(sp, "update_frame", update(missing, 1, s.base))
        assertEquals("NOT_FOUND", Mcp.errorCode(other))
        assertEquals(other, none, "남의 프로젝트와 없는 프로젝트는 같은 본문")
        val (_, otherRead) = client.tool(sp, "read_frame", Mcp.frameArgs(s.pid, s.did))
        assertEquals(other, otherRead)
        assertEquals(snap, Ws.snapshot(s.pid))
    }

    @Test
    fun `A9 프로토콜 목록·판 협상·헤더 검증·직전 판 핸드셰이크`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pat = TestPat.insert(a.id)
        val s = client.setup(a)
        suspend fun rpc(method: String, params: JsonObject = JsonObject(emptyMap()), name: String? = null, headers: Map<String, String?> = emptyMap()) =
            client.mcp(pat, Mcp.request(method, params), name, headers)
        fun result(text: String) = Ws.body(text).getValue("result").jsonObject
        fun error(text: String) = Ws.body(text).getValue("error").jsonObject

        val discover = rpc("server/discover")
        assertEquals(HttpStatusCode.OK, discover.status)
        val d = result(discover.bodyAsText())
        assertEquals(McpServer.SUPPORTED, d.getValue("supportedVersions").jsonArray.map { it.jsonPrimitive.content })
        assertEquals("drawyourhtml", d.getValue("_meta").jsonObject.getValue("io.modelcontextprotocol/serverInfo").jsonObject.getValue("name").jsonPrimitive.content)
        assertEquals("private", d.getValue("cacheScope").jsonPrimitive.content)

        val tools = result(rpc("tools/list").bodyAsText()).getValue("tools").jsonArray.map { it.jsonObject }
        assertEquals(listOf("list_projects", "get_document", "read_frame", "update_frame"), tools.map { it.getValue("name").jsonPrimitive.content })
        tools.forEach { assertEquals("object", it.getValue("inputSchema").jsonObject.getValue("type").jsonPrimitive.content) }
        val resources = result(rpc("resources/list").bodyAsText()).getValue("resources").jsonArray.map { it.jsonObject.getValue("uri").jsonPrimitive.content }
        assertEquals(listOf("dyh://rules/spec-v1", "dyh://schema/scene-v1", "dyh://schema/frame-content"), resources)
        val templates = result(rpc("resources/templates/list").bodyAsText()).getValue("resourceTemplates").jsonArray
        assertEquals("dyh://projects/{projectId}/assets/{sha256}", templates[0].jsonObject.getValue("uriTemplate").jsonPrimitive.content)
        val prompts = result(rpc("prompts/list").bodyAsText()).getValue("prompts").jsonArray.map { it.jsonObject.getValue("name").jsonPrimitive.content }
        assertEquals(listOf("make_spec_html", "apply_my_edits"), prompts)

        // 리소스 읽기: 문서·스키마·자산(blob)·없는 자산
        for (uri in resources) {
            val res = rpc("resources/read", buildJsonObject { put("uri", uri) }, name = uri)
            val c = result(res.bodyAsText()).getValue("contents").jsonArray.single().jsonObject
            assertTrue(c.getValue("text").jsonPrimitive.content.length > 100, uri)
        }
        val schema = Json.parseToJsonElement(McpText.file("frame-content.schema.json")).jsonObject
        assertEquals("dyh://schema/frame-content", schema.getValue("\$id").jsonPrimitive.content)
        val assetUri = "dyh://projects/${s.pid}/assets/${s.bg}"
        val blob = result(rpc("resources/read", buildJsonObject { put("uri", assetUri) }, name = assetUri).bodyAsText())
            .getValue("contents").jsonArray.single().jsonObject
        assertEquals("image/png", blob.getValue("mimeType").jsonPrimitive.content)
        assertContentEquals(Ws.png("bg"), Base64.getDecoder().decode(blob.getValue("blob").jsonPrimitive.content))
        val goneUri = "dyh://projects/${UUID.randomUUID()}/assets/${s.bg}"
        val gone = rpc("resources/read", buildJsonObject { put("uri", goneUri) }, name = goneUri)
        assertEquals(McpServer.INVALID_PARAMS, error(gone.bodyAsText()).getValue("code").jsonPrimitive.int)

        // 프롬프트: §6 프롬프트 + 요청 / 필수 인자 없음
        val p = rpc("prompts/get", buildJsonObject {
            put("name", "make_spec_html")
            putJsonObject("arguments") { put("request", "메모 목록 화면") }
        }, name = "make_spec_html")
        val text = result(p.bodyAsText()).getValue("messages").jsonArray[0].jsonObject.getValue("content").jsonObject.getValue("text").jsonPrimitive.content
        assertTrue(text.startsWith("drawyourhtml 표준 시안 규격 dyh-spec v1로") && text.endsWith("[요청]: 메모 목록 화면"), text)
        val noArg = rpc("prompts/get", buildJsonObject { put("name", "apply_my_edits") }, name = "apply_my_edits")
        assertEquals(McpServer.INVALID_PARAMS, error(noArg.bodyAsText()).getValue("code").jsonPrimitive.int)

        // 헤더 검증: 판 미지원 -32022 / Mcp-Method 불일치 / Mcp-Name 없음 / _meta 판 불일치 → 400 -32020
        val unsupported = rpc("tools/list", headers = mapOf("MCP-Protocol-Version" to "1900-01-01"))
        assertEquals(HttpStatusCode.BadRequest, unsupported.status)
        val ue = error(unsupported.bodyAsText())
        assertEquals(McpServer.UNSUPPORTED_VERSION, ue.getValue("code").jsonPrimitive.int)
        assertEquals("1900-01-01", ue.getValue("data").jsonObject.getValue("requested").jsonPrimitive.content)
        val wrongMethod = rpc("tools/list", headers = mapOf("Mcp-Method" to "prompts/list"))
        assertEquals(HttpStatusCode.BadRequest, wrongMethod.status)
        assertEquals(McpServer.HEADER_MISMATCH, error(wrongMethod.bodyAsText()).getValue("code").jsonPrimitive.int)
        val noName = rpc("tools/call", buildJsonObject { put("name", "list_projects") })
        assertEquals(HttpStatusCode.BadRequest, noName.status)
        assertEquals(McpServer.HEADER_MISMATCH, error(noName.bodyAsText()).getValue("code").jsonPrimitive.int)
        // base64 표기 Mcp-Name은 풀어서 비교
        val b64 = "=?base64?" + Base64.getEncoder().encodeToString("list_projects".toByteArray()) + "?="
        assertEquals(HttpStatusCode.OK, rpc("tools/call", buildJsonObject { put("name", "list_projects") }, name = b64).status)
        val metaMismatch = client.mcp(pat, Mcp.request("tools/list", version = "2025-11-25"))
        assertEquals(HttpStatusCode.BadRequest, metaMismatch.status)
        val unknown = rpc("nope/method")
        assertEquals(HttpStatusCode.NotFound, unknown.status)
        assertEquals(McpServer.METHOD_NOT_FOUND, error(unknown.bodyAsText()).getValue("code").jsonPrimitive.int)
        val unknownTool = rpc("tools/call", buildJsonObject { put("name", "drop_db") }, name = "drop_db")
        assertEquals(McpServer.INVALID_PARAMS, error(unknownTool.bodyAsText()).getValue("code").jsonPrimitive.int)
        val batch = client.post("/mcp") {
            header(HttpHeaders.Authorization, "Bearer $pat")
            setBody(TextContent("[]", ContentType.Application.Json))
        }
        assertEquals(HttpStatusCode.BadRequest, batch.status)

        // 직전 판(2025-11-25) 클라이언트: initialize(헤더 없음) → 세션 id 없이 협상, initialized 알림 202, 이후 요청
        val init = client.post("/mcp") {
            header(HttpHeaders.Authorization, "Bearer $pat")
            setBody(TextContent(buildJsonObject {
                put("jsonrpc", "2.0"); put("id", 0); put("method", "initialize")
                putJsonObject("params") {
                    put("protocolVersion", "2025-11-25")
                    putJsonObject("capabilities") {}
                    putJsonObject("clientInfo") { put("name", "test"); put("version", "1") }
                }
            }.toString(), ContentType.Application.Json))
        }
        assertEquals(HttpStatusCode.OK, init.status, init.bodyAsText())
        assertNull(init.headers["Mcp-Session-Id"])
        val ir = result(init.bodyAsText())
        assertEquals("2025-11-25", ir.getValue("protocolVersion").jsonPrimitive.content)
        assertTrue("tools" in ir.getValue("capabilities").jsonObject)
        val note = client.post("/mcp") {
            header(HttpHeaders.Authorization, "Bearer $pat")
            header("MCP-Protocol-Version", "2025-11-25")
            setBody(TextContent("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}", ContentType.Application.Json))
        }
        assertEquals(HttpStatusCode.Accepted, note.status)
        assertEquals("", note.bodyAsText())
        val legacyList = client.post("/mcp") {
            header(HttpHeaders.Authorization, "Bearer $pat")
            header("MCP-Protocol-Version", "2025-11-25")
            setBody(TextContent("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}", ContentType.Application.Json))
        }
        assertEquals(HttpStatusCode.OK, legacyList.status, legacyList.bodyAsText())
        assertEquals(4, result(legacyList.bodyAsText()).getValue("tools").jsonArray.size)

        // GET 스트림 없음, 낯선 Origin 403
        val get = client.get("/mcp") { header(HttpHeaders.Authorization, "Bearer $pat") }
        assertEquals(HttpStatusCode.MethodNotAllowed, get.status)
        val evil = rpc("tools/list", headers = mapOf(HttpHeaders.Origin to "https://evil.example"))
        assertEquals(HttpStatusCode.Forbidden, evil.status)
    }

    @Test
    fun `A10 SKILL-md는 인증 없이 markdown, 주소만 채우고 비밀은 자리표시자`() = testApplication {
        configureApiTestApp()
        val res = client.get("/SKILL.md")
        assertEquals(HttpStatusCode.OK, res.status)
        assertEquals(ContentType.parse("text/markdown; charset=utf-8"), res.contentType())
        val text = res.bodyAsText()
        assertTrue(text.contains("http://localhost/mcp"))
        assertFalse(text.contains("{{BASE_URL}}"))
        assertFalse(Regex("dyh_(pat|tkt)_[A-Za-z0-9_-]{43}").containsMatchIn(text), "실제 토큰·티켓 모양이 없어야 한다")
        for (step in listOf("claude mcp add --transport http", "bearer_token_env_var", "list_projects", "<연결 티켓>")) {
            assertTrue(text.contains(step), step)
        }
    }

    @Test
    fun `자원 문서는 원본과 같다(spec-v1 = 표준 시안 규격, scene-v1 = 요구사항 §5)`() {
        val spec = java.io.File(Mcp.repoRoot, "개발산출물/표준_시안_규격.md").readText()
        assertEquals(spec, McpText.file("spec-v1.md"))
        val req = java.io.File(Mcp.repoRoot, "개발산출물/요구사항.md").readText()
        val section = "## 5. 데이터 계약" + req.substringAfter("## 5. 데이터 계약").substringBefore("## 6.")
        assertEquals(section, McpText.file("scene-v1.md"))
    }

    @Test
    fun `PR32 리뷰 — update_frame에서 현재 revision보다 큰 baseRevision은 AI 검증 생략 없이 409 REVISION_CONFLICT`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pat = TestPat.insert(a.id)
        val s = client.setup(a)
        // stored revision은 1인데 baseRevision=2로 요청(board를 바꾼 잘못된 본문이어도 먼저 409)
        val badBoard = buildJsonObject {
            for ((k, v) in s.base) if (k == "board") put(k, JsonNull) else put(k, v)
        }
        val (err, out) = client.tool(pat, "update_frame", update(s, 2, badBoard))
        assertTrue(err)
        val body = out.getValue("error").jsonObject
        assertEquals("REVISION_CONFLICT", body.getValue("code").jsonPrimitive.content)
        assertEquals(1, body.getValue("detail").jsonObject.getValue("currentRevision").jsonPrimitive.long)
    }
}
