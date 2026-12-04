// F5-2 명세 §7 WT17 — 파츠 동기화(만들기 재생·자산 참조·dataURL 금지·개수 상한·권한·격리)
package dyh.workspace

import dyh.support.TestDb
import dyh.support.TestMember
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.projectWithDoc
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import org.jetbrains.exposed.sql.transactions.transaction
import java.util.UUID
import kotlin.test.*

class PartApiTest {

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    private fun error(text: String, code: String): JsonObject = assertStandardError(text, code)

    private fun part(thumb: String, name: String = "카드", nodes: List<JsonObject> = listOf(Ws.leaf("n1"))) = buildJsonObject {
        put("name", name)
        put("sourceKind", "html")
        put("thumbnailAsset", Ws.ref(thumb))
        put("width", 120)
        put("height", 48)
        put("nodes", JsonArray(nodes))
    }

    @Test
    fun `WT17 파츠 — 재생·자산 누락·dataURL·상한·viewer·남의 프로젝트·멱등 삭제`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val e = TestUser.create("편집자")
        val v = TestUser.create("뷰어")
        val b = TestUser.create("비")
        val setup = client.projectWithDoc(a)
        val other = client.projectWithDoc(a, "other-bg")
        TestMember.insert(setup.pid, e.id, "editor")
        TestMember.insert(setup.pid, v.id, "viewer")
        val base = "/api/v1/projects/${setup.pid}/parts"

        val id = UUID.randomUUID()
        val first = client.call(HttpMethod.Put, "$base/$id", e, part(setup.bg))
        assertEquals(HttpStatusCode.Created, first.status, first.bodyAsText())
        val summary = Ws.body(first.bodyAsText())
        assertEquals(setOf("id", "name", "sourceKind", "thumbnailAsset", "width", "height", "createdAt", "createdBy"), summary.keys)
        assertEquals("편집자", summary.getValue("createdBy").jsonObject.getValue("displayName").jsonPrimitive.content)
        val again = client.call(HttpMethod.Put, "$base/$id", e, part(setup.bg, name = "다른 이름"))
        assertEquals(HttpStatusCode.OK, again.status)
        assertEquals(summary, Ws.body(again.bodyAsText()))
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_parts WHERE id = '$id'"))

        val read = client.call(HttpMethod.Get, "$base/$id", v)
        assertEquals(HttpStatusCode.OK, read.status)
        assertEquals(buildJsonObject { put("id", id.toString()); put("nodes", JsonArray(listOf(Ws.leaf("n1")))) }, Ws.body(read.bodyAsText()))
        val list = Ws.body(client.call(HttpMethod.Get, base, v).bodyAsText()).getValue("parts").jsonArray
        assertEquals(listOf(summary), list.toList())

        val absent = "d".repeat(64)
        val noThumb = client.call(HttpMethod.Put, "$base/${UUID.randomUUID()}", e, part(absent))
        assertEquals(HttpStatusCode.BadRequest, noThumb.status)
        assertEquals(JsonArray(listOf(JsonPrimitive(absent))), error(noThumb.bodyAsText(), "ASSET_MISSING").getValue("detail").jsonObject.getValue("missing"))

        val dataUrl = client.call(HttpMethod.Put, "$base/${UUID.randomUUID()}", e,
            part(setup.bg, nodes = listOf(Ws.leaf("n1") { put("imageDataUrl", "data:image/png;base64,AAAA") })))
        assertEquals(HttpStatusCode.BadRequest, dataUrl.status)
        assertEquals("nodes[0].imageDataUrl", error(dataUrl.bodyAsText(), "INVALID_INPUT").getValue("detail").jsonObject.getValue("path").jsonPrimitive.content)

        // 200개까지 채우고 201번째는 409 PART_LIMIT(기존 id 재전송은 여전히 200)
        transaction(TestDb.database) {
            exec("""
                INSERT INTO project_parts (id, project_id, name, source_kind, thumbnail_sha256, width, height, nodes, nodes_bytes, created_at)
                SELECT gen_random_uuid(), '${setup.pid}', 'p' || g, 'html', '${setup.bg}', 1, 1, '\x00'::bytea, 1, now() - interval '1 day'
                FROM generate_series(1, 199) g
            """.trimIndent())
        }
        val over = client.call(HttpMethod.Put, "$base/${UUID.randomUUID()}", e, part(setup.bg))
        assertEquals(HttpStatusCode.Conflict, over.status)
        assertEquals(buildJsonObject { put("limit", 200) }, error(over.bodyAsText(), "PART_LIMIT").getValue("detail"))
        assertEquals(HttpStatusCode.OK, client.call(HttpMethod.Put, "$base/$id", e, part(setup.bg)).status)

        val viewerPut = client.call(HttpMethod.Put, "$base/${UUID.randomUUID()}", v, part(setup.bg))
        val viewerDel = client.call(HttpMethod.Delete, "$base/$id", v)
        for (res in listOf(viewerPut, viewerDel)) {
            assertEquals(HttpStatusCode.Forbidden, res.status)
            error(res.bodyAsText(), "READ_ONLY")
        }

        // 비멤버 B: R13~R16 모두 WT1과 같은 404 본문
        val notFound = client.call(HttpMethod.Get, "/api/v1/projects/${UUID.randomUUID()}", a).bodyAsText()
        val outsider = listOf(
            client.call(HttpMethod.Get, base, b),
            client.call(HttpMethod.Get, "$base/$id", b),
            client.call(HttpMethod.Put, "$base/${UUID.randomUUID()}", b, part(setup.bg)),
            client.call(HttpMethod.Delete, "$base/$id", b)
        )
        for (res in outsider) {
            assertEquals(HttpStatusCode.NotFound, res.status)
            assertEquals(notFound, res.bodyAsText())
        }
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_parts WHERE id = '$id'"))

        // 다른 프로젝트의 파츠 id: R14 404, R15 409 ID_CONFLICT, R16 204(지우지 않음)
        val otherBase = "/api/v1/projects/${other.pid}/parts"
        val wrongRead = client.call(HttpMethod.Get, "$otherBase/$id", a)
        assertEquals(HttpStatusCode.NotFound, wrongRead.status)
        assertEquals("파츠를 찾을 수 없습니다.", error(wrongRead.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
        val wrongPut = client.call(HttpMethod.Put, "$otherBase/$id", a, part(other.bg))
        assertEquals(HttpStatusCode.Conflict, wrongPut.status)
        error(wrongPut.bodyAsText(), "ID_CONFLICT")
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "$otherBase/$id", a).status)
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_parts WHERE id = '$id'"))

        // 멱등 삭제
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "$base/$id", e).status)
        assertEquals(HttpStatusCode.NoContent, client.call(HttpMethod.Delete, "$base/$id", e).status)
        assertEquals(0L, Ws.count("SELECT count(*) FROM project_parts WHERE id = '$id'"))
    }
}
