// EDIT 명세 §3 EDIT-3 승인 · V4·V5 — AI 표시 저장 검증, MCP 숨김·보존, 이력·권한
package dyh.mcp

import dyh.api.InvalidInputException
import dyh.collaboration.CollaborationConfig
import dyh.collaboration.InvitationKeys
import dyh.mcp.Mcp.tool
import dyh.support.TestDb
import dyh.support.TestMember
import dyh.support.TestPat
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.projectWithDoc
import dyh.support.Ws.saveFrame
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import dyh.workspace.FrameContent
import io.ktor.client.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import java.util.UUID
import kotlin.test.*

class EditAnnotationTest {
    private fun resource(name: String) = checkNotNull(javaClass.getResource("/$name")).readText()
    private val data = Json.parseToJsonElement(resource("edit-annotations.json")).jsonObject

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    /** Node `cloud-content.test.js`의 `patched`와 같은 규칙: 점 표기 자리에 값을 넣고, 값이 없으면 키를 지운다 */
    private fun patched(at: JsonElement, keys: List<String>, value: JsonElement?): JsonElement {
        val key = keys.first()
        if (at is JsonArray) {
            val i = key.toInt()
            val next = if (keys.size == 1) checkNotNull(value) else patched(at[i], keys.drop(1), value)
            return JsonArray(at.mapIndexed { j, e -> if (j == i) next else e })
        }
        val obj = at.jsonObject
        if (keys.size == 1) return if (value == null) JsonObject(obj - key) else JsonObject(obj + (key to value))
        return JsonObject(obj + (key to patched(obj.getValue(key), keys.drop(1), value)))
    }

    private fun path(e: InvalidInputException) = checkNotNull(e.detail).getValue("path").jsonPrimitive.content

    @Test
    fun `공용 예제는 통과하고 위반 예제는 경로와 함께 거부한다`() {
        assertEquals(1, FrameContent.validateFrame(data, "content").size, "표시는 자산을 참조하지 않는다")
        for (c in Json.parseToJsonElement(resource("edit-annotation-cases.json")).jsonArray.map { it.jsonObject }) {
            val name = c.getValue("name").jsonPrimitive.content
            val bad = patched(data, c.getValue("path").jsonPrimitive.content.split("."), c["value"]).jsonObject
            val e = assertFailsWith<InvalidInputException>(name) { FrameContent.validateFrame(bad, "content") }
            assertTrue(path(e).startsWith("content.annotations"), "$name: ${path(e)}")
        }
        val shared = JsonObject(data + ("nodes" to JsonArray(listOf(Ws.leaf("m1")))))
        assertFailsWith<InvalidInputException>("시안 요소와 id 중복") { FrameContent.validateFrame(shared, "content") }
        val noBoard = JsonObject(data + ("board" to JsonNull))
        assertFailsWith<InvalidInputException>("보드 없는 표시") { FrameContent.validateFrame(noBoard, "content") }
    }

    @Test
    fun `표시를 빼먹은 덮어쓰기만 막고 빈 배열은 명시적 삭제로 받는다`() {
        val gz = FrameContent.gzip(data.toString())
        val e = assertFailsWith<InvalidInputException> { FrameContent.requireCompatible(gz, JsonObject(data - "annotations")) }
        assertEquals("content.annotations", path(e))
        FrameContent.requireCompatible(gz, JsonObject(data + ("annotations" to JsonArray(emptyList()))))
        val none = FrameContent.gzip(JsonObject(data + ("annotations" to JsonArray(emptyList()))).toString())
        FrameContent.requireCompatible(none, JsonObject(data - "annotations"))
    }

    @Test
    fun `MCP는 표시를 읽지도 바꾸지도 못하고 쓰기 뒤에도 표시가 그대로 남는다`() = testApplication {
        configureApiTestApp()
        val owner = TestUser.create("owner")
        val pat = TestPat.insert(owner.id)
        val setup = client.projectWithDoc(owner)
        val marked = JsonObject(setup.content + data.filterKeys { it == "annotations" || it == "drawingVersion" })
        val saved = client.saveFrame(owner, setup.pid, setup.did, 1, UUID.randomUUID(), marked)
        assertEquals(HttpStatusCode.OK, saved.status, saved.bodyAsText())
        val rest = Ws.framePath(setup.pid, setup.did)
        suspend fun stored() = Ws.body(client.call(HttpMethod.Get, rest, owner).bodyAsText()).getValue("content").jsonObject

        val (err, read) = client.tool(pat, "read_frame", Mcp.frameArgs(setup.pid, setup.did))
        assertFalse(err, read.toString())
        assertEquals(setOf("revision", "updatedAt", "source", "scene", "content"), read.keys)
        for (secret in listOf("annotations", "각각", "글만 있는 요청")) assertFalse(secret in read.toString(), secret)
        val content = read.getValue("content").jsonObject

        fun args(base: Long, saveId: UUID, body: JsonObject) = Mcp.frameArgs(setup.pid, setup.did) {
            put("baseRevision", base)
            put("saveId", saveId.toString())
            put("content", body)
        }
        // 빈 배열로 지우기, 원본을 그대로 돌려보내기 모두 거부한다
        for (value in listOf(JsonArray(emptyList()), data.getValue("annotations"))) {
            val (bad, res) = client.tool(pat, "update_frame", args(2, UUID.randomUUID(), JsonObject(content + ("annotations" to value))))
            assertTrue(bad)
            assertEquals("INVALID_INPUT", Mcp.errorCode(res))
            assertEquals("content.annotations", res.getValue("error").jsonObject.getValue("detail").jsonObject.getValue("path").jsonPrimitive.content)
        }
        assertEquals(marked, stored())

        val saveId = UUID.randomUUID()
        val edited = JsonObject(content + ("nodes" to JsonArray(emptyList())))
        val (failed, first) = client.tool(pat, "update_frame", args(2, saveId, edited))
        assertFalse(failed, first.toString())
        assertEquals(JsonObject(edited + ("annotations" to data.getValue("annotations"))), stored())
        // 같은 saveId 재전송은 보존한 표시까지 같은 본문으로 본다
        assertEquals(false to first, client.tool(pat, "update_frame", args(2, saveId, edited)))
        assertEquals("REVISION_CONFLICT", Mcp.errorCode(client.tool(pat, "update_frame", args(2, saveId, content)).second))
        assertEquals(3, Ws.frameRevision(setup.pid, setup.did))
    }

    @Test
    fun `구버전 누락 쓰기 거부·보기 전용 읽기·권한 회수·버전별 표시 복원`() = testApplication {
        val keys = InvitationKeys("test", mapOf("test" to ByteArray(32) { it.toByte() }))
        configureApiTestApp(collaborationConfig = CollaborationConfig(keys) { _, _ -> error("Unexpected verification") })
        val owner = TestUser.create("owner")
        val viewer = TestUser.create("viewer")
        val setup = client.projectWithDoc(owner)
        val path = Ws.framePath(setup.pid, setup.did)
        val marked = JsonObject(setup.content + ("annotations" to data.getValue("annotations")))
        suspend fun save(user: TestUser, body: JsonObject, base: Long) = client.saveFrame(user, setup.pid, setup.did, base, UUID.randomUUID(), body)
        suspend fun content(user: TestUser) = Ws.body(client.call(HttpMethod.Get, path, user).bodyAsText())["content"]
        suspend fun restore(rev: Long, base: Long) = client.call(HttpMethod.Post, "$path/history/$rev/restore", owner, buildJsonObject {
            put("baseRevision", base)
            put("saveId", UUID.randomUUID().toString())
        }).status

        assertEquals(HttpStatusCode.OK, save(owner, marked, 1).status)
        assertEquals(HttpStatusCode.NotFound, client.call(HttpMethod.Get, path, viewer).status)
        TestMember.insert(setup.pid, viewer.id, "viewer")
        assertEquals(marked, content(viewer), "보기 전용 구성원도 표시를 본다")
        assertEquals(HttpStatusCode.Forbidden, save(viewer, marked, 2).status)
        val project = "/api/v1/projects/${setup.pid}"
        val member = Ws.body(client.call(HttpMethod.Get, "$project/sharing", owner).bodyAsText()).getValue("members").jsonArray
            .map { it.jsonObject }.single { it["userId"] == JsonPrimitive(viewer.id.toString()) }
        val version = member.getValue("version").jsonPrimitive.content
        assertTrue(client.call(HttpMethod.Delete, "$project/members/${viewer.id}?expectedVersion=$version", owner).status.isSuccess())
        assertEquals(HttpStatusCode.NotFound, client.call(HttpMethod.Get, path, viewer).status)

        // EDIT-2 화면(drawingVersion만 보냄)의 누락 저장
        val old = save(owner, JsonObject(setup.content + ("drawingVersion" to JsonPrimitive(1))), 2)
        assertEquals(HttpStatusCode.BadRequest, old.status)
        val detail = assertStandardError(old.bodyAsText(), "INVALID_INPUT").toString()
        assertTrue("content.annotations" in detail, detail)
        assertEquals(marked, content(owner))

        assertEquals(HttpStatusCode.OK, restore(1, 2))
        assertEquals(setup.content, content(owner), "표시가 없던 버전에는 표시가 없다")
        assertEquals(HttpStatusCode.OK, restore(2, 3))
        assertEquals(marked, content(owner))
        val cleared = JsonObject(setup.content + ("annotations" to JsonArray(emptyList())))
        assertEquals(HttpStatusCode.OK, save(owner, cleared, 4).status)
        assertEquals(cleared, content(owner))
    }
}
