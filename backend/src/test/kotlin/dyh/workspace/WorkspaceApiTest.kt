// F5-2 명세 §7 WT1~WT5·WT13~WT15 — 격리·역할·생성 멱등·문서 교체·PAT 차단·삭제 연쇄·문서 메타 규칙
package dyh.workspace

import dyh.support.TestDb
import dyh.support.TestMember
import dyh.support.TestPat
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.createProject
import dyh.support.Ws.projectWithDoc
import dyh.support.Ws.putAsset
import dyh.support.Ws.putDocument
import dyh.support.Ws.saveFrame
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import io.ktor.client.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.testing.*
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import java.util.UUID
import kotlin.test.*

class WorkspaceApiTest {

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    private fun error(text: String, code: String): JsonObject = assertStandardError(text, code)

    /** R3~R12를 한 번씩. 본문은 모두 유효해서 400·413 전에 멤버십 판정에 닿는다 */
    private suspend fun HttpClient.everyRoute(user: TestUser, pid: UUID, did: UUID, bg: String, assetBytes: ByteArray): List<Pair<String, HttpResponse>> {
        val content = Ws.content(bg)
        return listOf(
            "R3" to call(HttpMethod.Get, "/api/v1/projects/$pid", user),
            "R4" to call(HttpMethod.Patch, "/api/v1/projects/$pid", user, buildJsonObject { put("name", "탈취") }),
            "R5" to call(HttpMethod.Delete, "/api/v1/projects/$pid", user),
            "R6" to call(HttpMethod.Get, "/api/v1/projects/$pid/document", user),
            "R7" to putDocument(user, pid, Ws.singleDoc(UUID.randomUUID(), did, content)),
            "R8" to call(HttpMethod.Get, Ws.framePath(pid, did), user),
            "R9" to saveFrame(user, pid, did, 1, UUID.randomUUID(), content),
            "R10" to call(HttpMethod.Post, "/api/v1/projects/$pid/assets/missing", user,
                buildJsonObject { putJsonArray("sha256") { add(bg) } }),
            "R11" to putAsset(user, pid, assetBytes),
            "R12" to call(HttpMethod.Get, "/api/v1/projects/$pid/assets/$bg", user)
        )
    }

    @Test
    fun `WT1 남의 프로젝트와 없는 프로젝트는 R3~R12 모두 같은 404, A 데이터 불변`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val b = TestUser.create("비")
        val setup = client.projectWithDoc(a)
        val before = Ws.snapshot(setup.pid)
        val extra = Ws.png("다른 그림")

        val foreign = client.everyRoute(b, setup.pid, setup.did, setup.bg, extra)
        val absent = client.everyRoute(b, UUID.randomUUID(), setup.did, setup.bg, extra)
        for ((pair1, pair2) in foreign.zip(absent)) {
            val (name, res) = pair1
            assertEquals(HttpStatusCode.NotFound, res.status, "$name 남의 것")
            assertEquals(HttpStatusCode.NotFound, pair2.second.status, "$name 없는 것")
            val text = res.bodyAsText()
            assertEquals("프로젝트를 찾을 수 없습니다.", error(text, "NOT_FOUND").getValue("message").jsonPrimitive.content, name)
            assertEquals(text, pair2.second.bodyAsText(), "$name 본문 바이트 동일")
        }
        assertEquals(before, Ws.snapshot(setup.pid))
        assertEquals(1, Ws.frameRevision(setup.pid, setup.did))

        // 형식이 틀린 경로 값도 같은 404
        for (path in listOf("/api/v1/projects/not-a-uuid", "/api/v1/projects/${setup.pid}/assets/XYZ",
                "/api/v1/projects/${setup.pid}/documents/${setup.did}/frames/D/default",
                "/api/v1/projects/${setup.pid}/documents/${setup.did}/frames/single/Bad_Id")) {
            val res = client.call(HttpMethod.Get, path, a)
            assertEquals(HttpStatusCode.NotFound, res.status, path)
            assertEquals("프로젝트를 찾을 수 없습니다.", error(res.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
        }
        // B의 목록에는 A의 프로젝트가 없다
        val list = Ws.body(client.call(HttpMethod.Get, "/api/v1/projects", b).bodyAsText())
        assertEquals(JsonArray(emptyList()), list.getValue("projects"))
    }

    @Test
    fun `WT2 viewer는 읽기만 되고 쓰기는 403 READ_ONLY, DB 불변`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val v = TestUser.create("뷰어")
        val setup = client.projectWithDoc(a)
        TestMember.insert(setup.pid, v.id, "viewer")
        val before = Ws.snapshot(setup.pid)

        val all = client.everyRoute(v, setup.pid, setup.did, setup.bg, Ws.png("뷰어 그림")).toMap()
        for (name in listOf("R3", "R6", "R8", "R12")) assertEquals(HttpStatusCode.OK, all.getValue(name).status, name)
        assertEquals("viewer", Ws.body(all.getValue("R3").bodyAsText()).getValue("role").jsonPrimitive.content)
        for (name in listOf("R4", "R7", "R9", "R10", "R11")) {
            val res = all.getValue(name)
            assertEquals(HttpStatusCode.Forbidden, res.status, name)
            assertEquals("보기 권한만 있어 바꿀 수 없습니다.", error(res.bodyAsText(), "READ_ONLY").getValue("message").jsonPrimitive.content)
        }
        assertEquals(HttpStatusCode.Forbidden, all.getValue("R5").status)
        error(all.getValue("R5").bodyAsText(), "OWNER_ONLY")
        assertEquals(before, Ws.snapshot(setup.pid))
    }

    @Test
    fun `WT3 editor는 쓰기 200, 삭제는 403 OWNER_ONLY`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val e = TestUser.create("편집자")
        val setup = client.projectWithDoc(a)
        TestMember.insert(setup.pid, e.id, "editor")

        val rename = client.call(HttpMethod.Patch, "/api/v1/projects/${setup.pid}", e, buildJsonObject { put("name", "새 이름") })
        assertEquals(HttpStatusCode.OK, rename.status)
        assertEquals("새 이름", Ws.body(rename.bodyAsText()).getValue("name").jsonPrimitive.content)
        assertEquals(HttpStatusCode.OK, client.saveFrame(e, setup.pid, setup.did, 1, UUID.randomUUID(), setup.content).status)
        val next = UUID.randomUUID()
        val replaced = client.putDocument(e, setup.pid, Ws.singleDoc(next, setup.did, setup.content))
        assertEquals(HttpStatusCode.OK, replaced.status, replaced.bodyAsText())
        val del = client.call(HttpMethod.Delete, "/api/v1/projects/${setup.pid}", e)
        assertEquals(HttpStatusCode.Forbidden, del.status)
        assertEquals("소유자만 삭제할 수 있습니다.", error(del.bodyAsText(), "OWNER_ONLY").getValue("message").jsonPrimitive.content)
        assertEquals(1L, Ws.count("SELECT count(*) FROM projects WHERE id = '${setup.pid}'"))
    }

    @Test
    fun `WT4 생성 멱등·id 충돌·이름 규칙·프로젝트 개수 상한`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val b = TestUser.create("비")
        val pid = UUID.randomUUID()
        fun create(name: String, id: UUID = pid) = buildJsonObject {
            put("id", id.toString())
            put("name", name)
            put("plan", "unlimited") // 요청 본문의 plan은 무시한다(W21)
        }

        val first = client.call(HttpMethod.Post, "/api/v1/projects", a, create("처음"))
        assertEquals(HttpStatusCode.Created, first.status)
        val firstBody = Ws.body(first.bodyAsText())
        assertEquals("owner", firstBody.getValue("role").jsonPrimitive.content)
        assertEquals(JsonNull, firstBody.getValue("documentId"))
        val again = client.call(HttpMethod.Post, "/api/v1/projects", a, create("다른 이름"))
        assertEquals(HttpStatusCode.OK, again.status)
        assertEquals(firstBody, Ws.body(again.bodyAsText()))

        val steal = client.call(HttpMethod.Post, "/api/v1/projects", b, create("탈취"))
        assertEquals(HttpStatusCode.Conflict, steal.status)
        error(steal.bodyAsText(), "ID_CONFLICT")
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_members WHERE project_id = '$pid'"))

        for (name in listOf("", "가".repeat(101))) {
            val res = client.call(HttpMethod.Post, "/api/v1/projects", a, create(name, UUID.randomUUID()))
            assertEquals(HttpStatusCode.BadRequest, res.status)
            assertEquals("name", error(res.bodyAsText(), "INVALID_INPUT").getValue("detail").jsonObject.getValue("path").jsonPrimitive.content)
        }
        assertEquals(HttpStatusCode.Created, client.call(HttpMethod.Post, "/api/v1/projects", a, create("가".repeat(100), UUID.randomUUID())).status)

        repeat(8) { client.createProject(a) }
        val eleventh = client.call(HttpMethod.Post, "/api/v1/projects", a, create("11번째", UUID.randomUUID()))
        assertEquals(HttpStatusCode.Conflict, eleventh.status)
        val limit = error(eleventh.bodyAsText(), "PROJECT_LIMIT")
        assertEquals(buildJsonObject { put("limit", 10) }, limit.getValue("detail"))
        assertEquals("프로젝트는 10개까지 만들 수 있습니다.", limit.getValue("message").jsonPrimitive.content)
        // 상한에서도 기존 id 재전송은 재생 200
        assertEquals(HttpStatusCode.OK, client.call(HttpMethod.Post, "/api/v1/projects", a, create("재전송")).status)
        assertEquals(1L, Ws.count("SELECT count(*) FROM users WHERE id = '${a.id}' AND plan = 'free'"))

        val u = TestUser.create("무제한", plan = "unlimited")
        repeat(11) { client.createProject(u) }
        assertEquals(11L, Ws.count("SELECT count(*) FROM project_members WHERE user_id = '${u.id}' AND role = 'owner'"))
        assertEquals(0L, Ws.count("SELECT count(*) FROM (SELECT project_id FROM project_members WHERE role = 'owner' GROUP BY project_id HAVING count(*) <> 1) x"))
        val list = Ws.body(client.call(HttpMethod.Get, "/api/v1/projects", a).bodyAsText()).getValue("projects").jsonArray
        assertEquals(10, list.size)
    }

    @Test
    fun `WT5 문서 교체 — 생성·재생·충돌·정상 교체`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pid = client.createProject(a)
        val bytes = Ws.png("bg")
        assertEquals(HttpStatusCode.Created, client.putAsset(a, pid, bytes).status)
        val content = Ws.content(Ws.hex(bytes))

        val empty = Ws.body(client.call(HttpMethod.Get, "/api/v1/projects/$pid/document", a).bodyAsText())
        assertEquals(JsonNull, empty.getValue("documentId"))
        assertEquals(JsonArray(emptyList()), empty.getValue("frames"))

        val d1 = UUID.randomUUID()
        val spec = Ws.specDoc(d1, null, content)
        val created = client.putDocument(a, pid, spec)
        assertEquals(HttpStatusCode.OK, created.status, created.bodyAsText())
        val createdBody = Ws.body(created.bodyAsText())
        assertEquals(listOf("A/default", "A/empty", "B/default"), createdBody.getValue("frames").jsonArray.map {
            it.jsonObject.getValue("variantId").jsonPrimitive.content + "/" + it.jsonObject.getValue("stateId").jsonPrimitive.content
        })
        assertTrue(createdBody.getValue("frames").jsonArray.all { it.jsonObject.getValue("revision").jsonPrimitive.long == 1L })
        assertEquals(0, Ws.history(pid).size)

        val rows = Ws.snapshot(pid)
        val replay = client.putDocument(a, pid, spec)
        assertEquals(HttpStatusCode.OK, replay.status)
        assertEquals(createdBody, Ws.body(replay.bodyAsText()))
        assertEquals(rows, Ws.snapshot(pid))

        // 프레임 하나를 저장해 이력을 만든 뒤, 틀린 expected로 교체 → 409, 맞는 expected → 옛 프레임·이력 보존
        assertEquals(HttpStatusCode.OK, client.saveFrame(a, pid, d1, 1, UUID.randomUUID(), content, "A", "default").status)
        val wrong = client.putDocument(a, pid, Ws.singleDoc(UUID.randomUUID(), UUID.randomUUID(), content))
        assertEquals(HttpStatusCode.Conflict, wrong.status)
        val detail = error(wrong.bodyAsText(), "DOCUMENT_CONFLICT").getValue("detail").jsonObject
        assertEquals(setOf("currentDocumentId", "updatedAt", "updatedBy", "source"), detail.keys)
        assertEquals(d1.toString(), detail.getValue("currentDocumentId").jsonPrimitive.content)
        assertEquals("에이", detail.getValue("updatedBy").jsonObject.getValue("displayName").jsonPrimitive.content)
        assertEquals("user", detail.getValue("source").jsonPrimitive.content)

        val d2 = UUID.randomUUID()
        val ok = client.putDocument(a, pid, Ws.singleDoc(d2, d1, content))
        assertEquals(HttpStatusCode.OK, ok.status)
        assertEquals("single", Ws.body(ok.bodyAsText()).getValue("kind").jsonPrimitive.content)
        assertEquals(3L, Ws.count("SELECT count(*) FROM frames WHERE document_id = '$d1'"))
        assertEquals(listOf(1L), Ws.history(pid).map { it.first })
        assertEquals(d2.toString(), Ws.body(client.call(HttpMethod.Get, "/api/v1/projects/$pid", a).bodyAsText()).getValue("documentId").jsonPrimitive.content)
    }

    @Test
    fun `WT13 작업공간 경로는 PAT를 받지 않는다`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val setup = client.projectWithDoc(a)
        val pat = TestPat.insert(a.id)
        val list = client.get("/api/v1/projects") { header(HttpHeaders.Authorization, "Bearer $pat") }
        val save = client.put(Ws.framePath(setup.pid, setup.did)) {
            header(HttpHeaders.Authorization, "Bearer $pat")
            setBody(TextContent(Ws.saveBody(1, UUID.randomUUID(), setup.content).toString(), ContentType.Application.Json))
        }
        for (res in listOf(list, save)) {
            assertEquals(HttpStatusCode.Unauthorized, res.status)
            assertEquals("이 경로는 개인 액세스 토큰을 받지 않습니다.", error(res.bodyAsText(), "UNAUTHORIZED").getValue("message").jsonPrimitive.content)
        }
        assertEquals(1, Ws.frameRevision(setup.pid, setup.did))
    }

    @Test
    fun `WT14 프로젝트 삭제는 그 프로젝트의 행만 연쇄로 지운다`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val gone = client.projectWithDoc(a, "bg1")
        val kept = client.projectWithDoc(a, "bg2")
        assertEquals(HttpStatusCode.OK, client.saveFrame(a, gone.pid, gone.did, 1, UUID.randomUUID(), gone.content).status)
        // 파츠(썸네일 자산 참조)도 함께 지워져야 한다
        val part = client.call(HttpMethod.Put, "/api/v1/projects/${gone.pid}/parts/${UUID.randomUUID()}", a, buildJsonObject {
            put("name", "카드")
            put("sourceKind", "selection")
            put("thumbnailAsset", Ws.ref(gone.bg))
            put("width", 10)
            put("height", 10)
            put("nodes", JsonArray(listOf(Ws.leaf("n1"))))
        })
        assertEquals(HttpStatusCode.Created, part.status, part.bodyAsText())
        val keptBefore = Ws.snapshot(kept.pid)

        val res = client.call(HttpMethod.Delete, "/api/v1/projects/${gone.pid}", a)
        assertEquals(HttpStatusCode.NoContent, res.status)
        assertEquals("", res.bodyAsText())
        for (table in listOf("project_members", "frames", "frame_history", "project_assets", "project_parts")) {
            assertEquals(0L, Ws.count("SELECT count(*) FROM $table WHERE project_id = '${gone.pid}'"), table)
        }
        assertEquals(0L, Ws.count("SELECT count(*) FROM projects WHERE id = '${gone.pid}'"))
        assertEquals(keptBefore, Ws.snapshot(kept.pid))
        assertEquals(HttpStatusCode.NotFound, client.call(HttpMethod.Get, "/api/v1/projects/${gone.pid}", a).status)
    }

    @Test
    fun `WT15 문서 메타 규칙 위반은 400과 detail path`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pid = client.createProject(a)
        val bytes = Ws.png("bg")
        client.putAsset(a, pid, bytes)
        val c = Ws.content(Ws.hex(bytes))
        fun spec(variants: List<Pair<String, List<String>>>, overlays: Map<Pair<String, String>, String?> = emptyMap(),
                 mutate: (MutableList<JsonObject>) -> Unit = {}) =
            Ws.specDoc(UUID.randomUUID(), null, c, variants, overlays, mutate)

        val single2 = JsonObject(Ws.singleDoc(UUID.randomUUID(), null, c).toMutableMap().also {
            it["frames"] = JsonArray(listOf(Ws.frame("single", "default", c), Ws.frame("single", "other", c)))
        })
        val cases: List<Pair<JsonObject, String>> = listOf(
            single2 to "frames",
            spec(listOf("A" to listOf("default"), "B" to listOf("default"))) to "variants",
            spec(listOf("A" to listOf("default", "s1", "s2", "s3", "s4"), "B" to listOf("default", "s1", "s2", "s3"),
                "C" to listOf("default", "s1", "s2", "s3"))) to "variants[0].stateIds",
            spec(listOf("A" to listOf("home", "empty"), "B" to listOf("default"))) to "variants[0].stateIds",
            spec(listOf("A" to listOf("default", "modal"), "B" to listOf("default")), mapOf(("A" to "modal") to null)) to "frames[1].baseStateId",
            spec(listOf("A" to listOf("default", "modal"), "B" to listOf("default")), mapOf(("A" to "modal") to "modal")) to "frames[1].baseStateId",
            spec(listOf("A" to listOf("default", "m1", "m2")), mapOf(("A" to "m1") to "m2", ("A" to "m2") to "m1")) to "frames[1].baseStateId",
            spec(listOf("A" to listOf("default", "empty"), "D" to listOf("default"))) to "variants[1].id",
            spec(listOf("A" to listOf("default", "empty"), "B" to listOf("default"))) { it.removeAt(1) } to "frames",
            JsonObject(Ws.singleDoc(UUID.randomUUID(), null, c).toMutableMap().also { it["kind"] = JsonPrimitive("multi") }) to "kind"
        )
        for ((body, path) in cases) {
            val res = client.putDocument(a, pid, body)
            assertEquals(HttpStatusCode.BadRequest, res.status, path)
            assertEquals(path, error(res.bodyAsText(), "INVALID_INPUT").getValue("detail").jsonObject.getValue("path").jsonPrimitive.content)
        }
        // documentId == expectedDocumentId 금지
        val same = UUID.randomUUID()
        val res = client.putDocument(a, pid, Ws.singleDoc(same, same, c))
        assertEquals("expectedDocumentId", error(res.bodyAsText(), "INVALID_INPUT").getValue("detail").jsonObject.getValue("path").jsonPrimitive.content)
        assertEquals(0L, Ws.count("SELECT count(*) FROM frames WHERE project_id = '$pid'"))
        // 필드 타입이 틀리면 detail 없는 형식 오류
        val broken = client.call(HttpMethod.Put, "/api/v1/projects/$pid/document", a, buildJsonObject { put("documentId", 1) })
        assertEquals(JsonNull, error(broken.bodyAsText(), "INVALID_INPUT").getValue("detail"))
    }
}
