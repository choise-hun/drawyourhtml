// F6-2 명세 §7 H1~H6 — 버전 이력 목록(R17)·본문(R18)·복원(R19)
package dyh.workspace

import dyh.collaboration.CollaborationConfig
import dyh.collaboration.InvitationKeys
import dyh.support.MutableClock
import dyh.support.TestDb
import dyh.support.TestMember
import dyh.support.TestUser
import dyh.support.Ws
import dyh.support.Ws.call
import dyh.support.Ws.projectWithDoc
import dyh.support.Ws.putDocument
import dyh.support.Ws.saveFrame
import dyh.support.assertStandardError
import dyh.support.configureApiTestApp
import io.ktor.client.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import java.time.Duration
import java.util.UUID
import kotlin.test.*

class HistoryApiTest {

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    private fun error(text: String, code: String): JsonObject = assertStandardError(text, code)

    private fun historyPath(pid: UUID, did: UUID, rev: Any? = null) =
        Ws.framePath(pid, did) + "/history" + (rev?.let { "/$it" } ?: "")

    private suspend fun HttpClient.restore(user: TestUser, pid: UUID, did: UUID, rev: Long, base: Long, saveId: UUID = UUID.randomUUID()) =
        call(HttpMethod.Post, historyPath(pid, did, rev) + "/restore", user, buildJsonObject {
            put("baseRevision", base)
            put("saveId", saveId.toString())
        })

    /** 현재 revision에서 저장 1회. 성공을 단언하고 새 revision을 돌려준다 */
    private suspend fun HttpClient.saveOk(user: TestUser, setup: Ws.Setup, base: Long, text: String): Long {
        val res = saveFrame(user, setup.pid, setup.did, base, UUID.randomUUID(), Ws.content(setup.bg, listOf(Ws.leaf("n1", text))))
        assertEquals(HttpStatusCode.OK, res.status, res.bodyAsText())
        return base + 1
    }

    @Test
    fun `EDIT2 drawing 누락 쓰기 거부 및 구문서와 그리기 이력 복원`() = testApplication {
        val keys = InvitationKeys("test", mapOf("test" to ByteArray(32) { it.toByte() }))
        configureApiTestApp(collaborationConfig = CollaborationConfig(keys) { _, _ -> error("Unexpected verification") })
        val owner = TestUser.create("owner")
        val viewer = TestUser.create("reader")
        val setup = client.projectWithDoc(owner)
        val path = Ws.framePath(setup.pid, setup.did)
        val sample = Json.parseToJsonElement(checkNotNull(HistoryApiTest::class.java.getResource("/edit-drawing.json")).readText()).jsonObject
        val drawing = JsonObject(sample + ("board" to setup.content.getValue("board")))
        suspend fun save(user: TestUser, data: JsonObject, base: Long) =
            client.saveFrame(user, setup.pid, setup.did, base, UUID.randomUUID(), data)
        assertEquals(HttpStatusCode.OK, save(owner, drawing, 1).status)
        assertEquals(HttpStatusCode.NotFound, client.call(HttpMethod.Get, path, viewer).status)
        TestMember.insert(setup.pid, viewer.id, "viewer")
        assertEquals(drawing, Ws.body(client.call(HttpMethod.Get, path, viewer).bodyAsText())["content"])
        assertEquals(HttpStatusCode.Forbidden, save(viewer, drawing, 2).status)
        val project = "/api/v1/projects/${setup.pid}"
        val members = Ws.body(client.call(HttpMethod.Get, "$project/sharing", owner).bodyAsText()).getValue("members").jsonArray
        val member = members.single { it.jsonObject["userId"] == JsonPrimitive(viewer.id.toString()) }.jsonObject
        val version = member.getValue("version").jsonPrimitive.content
        val removed = client.call(HttpMethod.Delete, "$project/members/${viewer.id}?expectedVersion=$version", owner)
        assertTrue(removed.status.isSuccess(), removed.bodyAsText())
        assertEquals(HttpStatusCode.NotFound, client.call(HttpMethod.Get, path, viewer).status)
        assertEquals(HttpStatusCode.Conflict, save(owner, setup.content, 1).status)
        val old = save(owner, setup.content, 2)
        assertEquals(HttpStatusCode.BadRequest, old.status)
        error(old.bodyAsText(), "INVALID_INPUT")
        assertEquals(HttpStatusCode.OK, client.restore(owner, setup.pid, setup.did, 1, 2).status)
        assertEquals(setup.content, Ws.body(client.call(HttpMethod.Get, path, owner).bodyAsText())["content"])
        assertEquals(HttpStatusCode.OK, client.restore(owner, setup.pid, setup.did, 2, 3).status)
        assertEquals(drawing, Ws.body(client.call(HttpMethod.Get, path, owner).bodyAsText())["content"])
        assertEquals(HttpStatusCode.OK, save(owner, JsonObject(setup.content + ("drawingVersion" to JsonPrimitive(1))), 4).status)
    }

    private fun historyGz(pid: UUID, rev: Long): ByteArray = Ws.history(pid).first { it.first == rev }.second

    @Test
    fun `H1 DEF-037 이력 목록은 같은 문서의 프레임 세 개를 각각 격리한다`() = testApplication {
        configureApiTestApp()
        val owner = TestUser.create("소유자")
        val editor = TestUser.create("편집자")
        val setup = client.projectWithDoc(owner)
        TestMember.insert(setup.pid, editor.id, "editor")
        val did = UUID.randomUUID()
        val frames = listOf("A" to "default", "A" to "empty", "B" to "default")
        val document = Ws.specDoc(did, setup.did, setup.content)
        val created = client.putDocument(owner, setup.pid, document)
        assertEquals(HttpStatusCode.OK, created.status, created.bodyAsText())

        for ((index, frame) in frames.withIndex()) {
            val (variant, state) = frame
            for (base in 1L..(index + 1L)) {
                val author = if (base % 2 == 1L) owner else editor
                val content = Ws.content(setup.bg, listOf(Ws.leaf("n1", "$variant/$state-$base")))
                val saved = client.saveFrame(author, setup.pid, did, base, UUID.randomUUID(), content, variant, state)
                assertEquals(HttpStatusCode.OK, saved.status, saved.bodyAsText())
            }
        }

        for ((index, frame) in frames.withIndex()) {
            val (variant, state) = frame
            val path = Ws.framePath(setup.pid, did, variant, state)
            val response = client.call(HttpMethod.Get, "$path/history", owner)
            assertEquals(HttpStatusCode.OK, response.status, response.bodyAsText())
            val history = Ws.body(response.bodyAsText())
            val current = history.getValue("current").jsonObject
            val head = client.call(HttpMethod.Get, path, owner)
            assertEquals(HttpStatusCode.OK, head.status, head.bodyAsText())
            val headBody = Ws.body(head.bodyAsText())
            assertEquals(index + 2L, current.getValue("revision").jsonPrimitive.long, frame.toString())
            assertEquals(headBody.getValue("revision"), current.getValue("revision"), frame.toString())
            assertEquals(headBody.getValue("updatedAt"), current.getValue("updatedAt"), frame.toString())
            val revisions = history.getValue("items").jsonArray.map { it.jsonObject.getValue("revision").jsonPrimitive.long }
            assertEquals(((index + 1L) downTo 1L).toList(), revisions, frame.toString())
        }
    }

    @Test
    fun `H1 이력 목록은 revision 내림차순·current 일치, 비멤버는 미존재와 같은 404`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val b = TestUser.create("비")
        val viewer = TestUser.create("보기")
        val stranger = TestUser.create("남")
        val setup = client.projectWithDoc(a)
        TestMember.insert(setup.pid, b.id, "editor")
        TestMember.insert(setup.pid, viewer.id, "viewer")

        // a(rev1 생성) → a 저장(이력 없음 → rev1 스냅샷) → b 저장(작성자 다름 → rev2) → a 저장(rev3)
        var rev = client.saveOk(a, setup, 1, "a1")
        rev = client.saveOk(b, setup, rev, "b1")
        rev = client.saveOk(a, setup, rev, "a2")
        assertEquals(4, rev)
        assertEquals(listOf(1L, 2L, 3L), Ws.history(setup.pid).map { it.first })

        for (user in listOf(a, viewer)) {
            val res = client.call(HttpMethod.Get, historyPath(setup.pid, setup.did), user)
            assertEquals(HttpStatusCode.OK, res.status, res.bodyAsText())
            assertEquals("no-store", res.headers[HttpHeaders.CacheControl])
            val body = Ws.body(res.bodyAsText())
            assertEquals(setOf("current", "items"), body.keys)
            val current = body.getValue("current").jsonObject
            assertEquals(setOf("revision", "updatedAt", "updatedBy", "source"), current.keys)
            assertEquals(4, current.getValue("revision").jsonPrimitive.long)
            assertEquals(a.id.toString(), current.getValue("updatedBy").jsonObject.getValue("id").jsonPrimitive.content)
            assertEquals("user", current.getValue("source").jsonPrimitive.content)

            // R8 머리와 같은 값
            val frame = Ws.body(client.call(HttpMethod.Get, Ws.framePath(setup.pid, setup.did), a).bodyAsText())
            assertEquals(frame.getValue("updatedAt"), current.getValue("updatedAt"))

            val items = body.getValue("items").jsonArray.map { it.jsonObject }
            assertEquals(listOf(3L, 2L, 1L), items.map { it.getValue("revision").jsonPrimitive.long })
            assertEquals(listOf("비", "에이", "에이"), items.map { it.getValue("author").jsonObject.getValue("displayName").jsonPrimitive.content })
            for (item in items) {
                assertEquals(setOf("revision", "createdAt", "author", "source", "contentBytes"), item.keys)
                assertEquals("user", item.getValue("source").jsonPrimitive.content)
                val r = item.getValue("revision").jsonPrimitive.long
                assertEquals(historyGz(setup.pid, r).size, item.getValue("contentBytes").jsonPrimitive.int)
            }
        }

        // 비멤버 = 미존재 프로젝트 = 형식 틀린 경로: 같은 404 본문(불변식 7)
        val hidden = client.call(HttpMethod.Get, historyPath(setup.pid, setup.did), stranger)
        val absent = client.call(HttpMethod.Get, historyPath(UUID.randomUUID(), setup.did), stranger)
        val malformed = client.call(HttpMethod.Get, Ws.framePath(setup.pid, setup.did, "Z") + "/history", a)
        for (res in listOf(hidden, absent, malformed)) assertEquals(HttpStatusCode.NotFound, res.status)
        assertEquals(hidden.bodyAsText(), absent.bodyAsText())
        assertEquals(hidden.bodyAsText(), malformed.bodyAsText())
        error(hidden.bodyAsText(), "NOT_FOUND")

        // 현재 문서에 없는 프레임 404(프레임), 옛 문서 id 409 DOCUMENT_REPLACED
        val noFrame = client.call(HttpMethod.Get, Ws.framePath(setup.pid, setup.did, "A", "default") + "/history", a)
        assertEquals(HttpStatusCode.NotFound, noFrame.status)
        assertEquals(FRAME_NOT_FOUND, error(noFrame.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
        val stale = client.call(HttpMethod.Get, historyPath(setup.pid, UUID.randomUUID()), a)
        assertEquals(HttpStatusCode.Conflict, stale.status)
        error(stale.bodyAsText(), "DOCUMENT_REPLACED")

        // 인증 없음 401
        assertEquals(HttpStatusCode.Unauthorized, client.call(HttpMethod.Get, historyPath(setup.pid, setup.did), null).status)
    }

    @Test
    fun `H2 이력 본문은 저장 바이트 그대로, 없는 revision은 404`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val b = TestUser.create("비")
        val setup = client.projectWithDoc(a)
        TestMember.insert(setup.pid, b.id, "editor")
        var rev = client.saveOk(a, setup, 1, "첫째")
        rev = client.saveOk(b, setup, rev, "둘째")
        client.saveOk(a, setup, rev, "셋째")

        for ((r, gz) in Ws.history(setup.pid)) {
            val res = client.call(HttpMethod.Get, historyPath(setup.pid, setup.did, r), b)
            assertEquals(HttpStatusCode.OK, res.status, res.bodyAsText())
            assertEquals("no-store", res.headers[HttpHeaders.CacheControl])
            val text = res.bodyAsText()
            // W15: 저장 문자열을 다시 직렬화하지 않고 잇는다(키 순서·숫자 표기 그대로)
            assertTrue(text.endsWith("\"content\":" + FrameContent.gunzip(gz) + "}"), text)
            val body = Ws.body(text)
            assertEquals(setOf("revision", "createdAt", "author", "source", "content"), body.keys)
            assertEquals(r, body.getValue("revision").jsonPrimitive.long)
            assertEquals("user", body.getValue("source").jsonPrimitive.content)
        }
        assertTrue(client.call(HttpMethod.Get, historyPath(setup.pid, setup.did, 1), a).bodyAsText().contains("\"y\":20.5"))

        for (bad in listOf("4", "99", "0", "-1", "abc", "1.5")) {
            val res = client.call(HttpMethod.Get, historyPath(setup.pid, setup.did, bad), a)
            assertEquals(HttpStatusCode.NotFound, res.status, bad)
            error(res.bodyAsText(), "NOT_FOUND")
        }
        val missing = client.call(HttpMethod.Get, historyPath(setup.pid, setup.did, 99), a)
        assertEquals(HISTORY_NOT_FOUND, error(missing.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
        // 비멤버는 있는 revision도 프로젝트 404
        val stranger = TestUser.create("남")
        val hidden = client.call(HttpMethod.Get, historyPath(setup.pid, setup.did, 1), stranger)
        assertEquals(PROJECT_NOT_FOUND, error(hidden.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
    }

    @Test
    fun `H3 복원은 새 revision으로 스냅샷 바이트를 쓰고 직전 본문을 강제로 남기며 20개 상한을 지킨다`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val b = TestUser.create("비")
        val setup = client.projectWithDoc(a)
        TestMember.insert(setup.pid, b.id, "editor")
        var rev = client.saveOk(a, setup, 1, "a1")
        rev = client.saveOk(b, setup, rev, "b1")
        rev = client.saveOk(a, setup, rev, "a2")
        assertEquals(listOf(1L, 2L, 3L), Ws.history(setup.pid).map { it.first })
        val currentBefore = Ws.frameContentGz(setup.pid, setup.did)
        val target = historyGz(setup.pid, 2)

        // 같은 사용자·같은 시각(10분 안)이라 W12 조건으로는 스냅샷이 안 생기지만 복원은 강제로 남긴다
        val res = client.restore(a, setup.pid, setup.did, 2, rev)
        assertEquals(HttpStatusCode.OK, res.status, res.bodyAsText())
        assertEquals("no-store", res.headers[HttpHeaders.CacheControl])
        val saved = Ws.body(res.bodyAsText())
        assertEquals(setOf("revision", "updatedAt"), saved.keys)
        assertEquals(rev + 1, saved.getValue("revision").jsonPrimitive.long)
        rev += 1
        assertEquals(rev, Ws.frameRevision(setup.pid, setup.did))
        assertContentEquals(target, Ws.frameContentGz(setup.pid, setup.did))
        assertEquals(listOf(1L, 2L, 3L, 4L), Ws.history(setup.pid).map { it.first })
        assertContentEquals(currentBefore, historyGz(setup.pid, 4))
        val head = Ws.body(client.call(HttpMethod.Get, Ws.framePath(setup.pid, setup.did), b).bodyAsText())
        assertEquals("user", head.getValue("source").jsonPrimitive.content)
        assertEquals(a.id.toString(), head.getValue("updatedBy").jsonObject.getValue("id").jsonPrimitive.content)

        // 복원도 되돌린다: 방금 남은 rev4로 복원 → 원래 본문
        val undo = client.restore(a, setup.pid, setup.did, 4, rev)
        assertEquals(HttpStatusCode.OK, undo.status, undo.bodyAsText())
        rev += 1
        assertContentEquals(currentBefore, Ws.frameContentGz(setup.pid, setup.did))

        // 이력을 20개까지 채운 뒤 가장 오래된 revision을 복원: 같은 트랜잭션에서 밀려나도 본문은 복사되고 20개 유지
        while (Ws.history(setup.pid).size < WorkspaceService.HISTORY_KEEP) {
            rev = client.saveOk(if (rev % 2L == 0L) a else b, setup, rev, "채움 $rev")
        }
        val full = Ws.history(setup.pid)
        assertEquals(WorkspaceService.HISTORY_KEEP, full.size)
        val oldest = full.first()
        val saveId = UUID.randomUUID()
        val evict = client.restore(a, setup.pid, setup.did, oldest.first, rev, saveId)
        assertEquals(HttpStatusCode.OK, evict.status, evict.bodyAsText())
        rev += 1
        assertContentEquals(oldest.second, Ws.frameContentGz(setup.pid, setup.did))
        val after = Ws.history(setup.pid).map { it.first }
        assertEquals(WorkspaceService.HISTORY_KEEP, after.size)
        assertFalse(oldest.first in after)
        assertEquals(rev - 1, after.last())

        // 밀려난 revision이어도 같은 saveId 재전송은 재생 200(같은 결과, 행 수 불변)
        val replay = client.restore(a, setup.pid, setup.did, oldest.first, rev - 1, saveId)
        assertEquals(HttpStatusCode.OK, replay.status, replay.bodyAsText())
        assertEquals(Ws.body(evict.bodyAsText()), Ws.body(replay.bodyAsText()))
        assertEquals(after, Ws.history(setup.pid).map { it.first })
    }

    @Test
    fun `H4 base 틀림은 409, 같은 saveId는 재생, viewer는 403 — 모두 DB 무변경`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val b = TestUser.create("비")
        val viewer = TestUser.create("보기")
        val setup = client.projectWithDoc(a)
        TestMember.insert(setup.pid, b.id, "editor")
        TestMember.insert(setup.pid, viewer.id, "viewer")
        var rev = client.saveOk(a, setup, 1, "a1")
        rev = client.saveOk(b, setup, rev, "b1")

        val saveId = UUID.randomUUID()
        val first = client.restore(a, setup.pid, setup.did, 1, rev, saveId)
        assertEquals(HttpStatusCode.OK, first.status, first.bodyAsText())
        rev += 1
        val before = Ws.snapshot(setup.pid)
        val content = Ws.frameContentGz(setup.pid, setup.did)
        val history = Ws.history(setup.pid).map { it.first }
        fun unchanged(name: String) {
            assertEquals(before, Ws.snapshot(setup.pid), name)
            assertContentEquals(content, Ws.frameContentGz(setup.pid, setup.did), name)
            assertEquals(history, Ws.history(setup.pid).map { it.first }, name)
        }

        // 응답만 잃은 재시도: 같은 saveId·같은 base → 새 쓰기 없이 같은 결과
        val replay = client.restore(a, setup.pid, setup.did, 1, rev - 1, saveId)
        assertEquals(HttpStatusCode.OK, replay.status, replay.bodyAsText())
        assertEquals(Ws.body(first.bodyAsText()), Ws.body(replay.bodyAsText()))
        unchanged("재생")

        // 다른 saveId로 옛 base → R9와 같은 409 detail
        val stale = client.restore(b, setup.pid, setup.did, 2, rev - 1)
        assertEquals(HttpStatusCode.Conflict, stale.status)
        val detail = error(stale.bodyAsText(), "REVISION_CONFLICT").getValue("detail").jsonObject
        assertEquals(setOf("currentRevision", "updatedAt", "updatedBy", "source"), detail.keys)
        assertEquals(rev, detail.getValue("currentRevision").jsonPrimitive.long)
        assertEquals(a.id.toString(), detail.getValue("updatedBy").jsonObject.getValue("id").jsonPrimitive.content)
        unchanged("409")

        val ro = client.restore(viewer, setup.pid, setup.did, 1, rev)
        assertEquals(HttpStatusCode.Forbidden, ro.status)
        error(ro.bodyAsText(), "READ_ONLY")
        unchanged("viewer")

        val stranger = TestUser.create("남")
        val hidden = client.restore(stranger, setup.pid, setup.did, 1, rev)
        assertEquals(HttpStatusCode.NotFound, hidden.status)
        assertEquals(PROJECT_NOT_FOUND, error(hidden.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
        unchanged("비멤버")

        val none = client.restore(a, setup.pid, setup.did, 99, rev)
        assertEquals(HttpStatusCode.NotFound, none.status)
        assertEquals(HISTORY_NOT_FOUND, error(none.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
        unchanged("없는 이력")

        val replaced = client.restore(a, setup.pid, UUID.randomUUID(), 1, rev)
        assertEquals(HttpStatusCode.Conflict, replaced.status)
        error(replaced.bodyAsText(), "DOCUMENT_REPLACED")
        unchanged("옛 문서")

        for (body in listOf(
            buildJsonObject { put("baseRevision", 0); put("saveId", UUID.randomUUID().toString()) },
            buildJsonObject { put("baseRevision", rev) },
            buildJsonObject { put("baseRevision", "$rev"); put("saveId", UUID.randomUUID().toString()) },
            buildJsonObject { put("baseRevision", rev); put("saveId", "not-a-uuid") }
        )) {
            val res = client.call(HttpMethod.Post, historyPath(setup.pid, setup.did, 1) + "/restore", a, body)
            assertEquals(HttpStatusCode.BadRequest, res.status, body.toString())
            error(res.bodyAsText(), "INVALID_INPUT")
        }
        unchanged("형식 오류")
    }

    @Test
    fun `H5 복원과 저장이 같은 base로 경합하면 정확히 하나만 성공하고 교착이 없다`() {
        val clock = MutableClock()
        testApplication {
            configureApiTestApp(clock = clock)
            val a = TestUser.create("에이")
            val b = TestUser.create("비")
            val setup = client.projectWithDoc(a)
            TestMember.insert(setup.pid, b.id, "editor")
            var rev = client.saveOk(a, setup, 1, "a1")
            rev = client.saveOk(b, setup, rev, "b1")

            repeat(20) { round ->
                // 매 회 10분 넘게 지나 R9도 늘 스냅샷한다 → 성공 1회마다 직전 본문 1행
                clock.now = clock.now.plus(Duration.ofMinutes(11))
                val before = Ws.history(setup.pid).map { it.first }
                val target = before.first()
                val (restored, saved) = withTimeout(Duration.ofSeconds(10).toMillis()) {
                    coroutineScope {
                        val r = async { client.restore(a, setup.pid, setup.did, target, rev) }
                        val s = async {
                            client.saveFrame(b, setup.pid, setup.did, rev, UUID.randomUUID(),
                                Ws.content(setup.bg, listOf(Ws.leaf("n1", "경합 $round"))))
                        }
                        r.await() to s.await()
                    }
                }
                val statuses = listOf(restored.status, saved.status)
                assertEquals(1, statuses.count { it == HttpStatusCode.OK }, "round $round: $statuses ${restored.bodyAsText()} ${saved.bodyAsText()}")
                for (res in listOf(restored, saved)) {
                    if (res.status != HttpStatusCode.OK) {
                        assertEquals(HttpStatusCode.Conflict, res.status)
                        error(res.bodyAsText(), "REVISION_CONFLICT")
                    }
                }
                rev += 1
                assertEquals(rev, Ws.frameRevision(setup.pid, setup.did))
                val after = Ws.history(setup.pid).map { it.first }
                assertEquals(minOf(WorkspaceService.HISTORY_KEEP, before.size + 1), after.size, "round $round")
                assertEquals(rev - 1, after.last(), "round $round")
            }
        }
    }

    @Test
    fun `H6 상한 직전 소유자의 복원은 413 QUOTA_EXCEEDED, 무변경`() {
        var freeLimit = Long.MAX_VALUE
        testApplication {
            configureApiTestApp(planLimits = { plan ->
                if (plan == Plan.FREE) PlanLimits(maxOwnedProjects = 10, maxOwnerAssetBytes = freeLimit) else PlanLimits.of(plan)
            })
            val a = TestUser.create("에이")
            val b = TestUser.create("비", plan = "unlimited")
            val setup = client.projectWithDoc(a)
            TestMember.insert(setup.pid, b.id, "editor")
            var rev = client.saveOk(a, setup, 1, "a1")
            rev = client.saveOk(a, setup, rev, "a2")
            assertEquals(listOf(1L), Ws.history(setup.pid).map { it.first })

            val used = Ws.count("""
                SELECT (SELECT COALESCE(SUM(size_bytes),0) FROM project_assets WHERE project_id = '${setup.pid}')
                     + (SELECT COALESCE(SUM(content_bytes),0) FROM frames WHERE project_id = '${setup.pid}')
                     + (SELECT COALESCE(SUM(content_bytes),0) FROM frame_history WHERE project_id = '${setup.pid}')
            """.trimIndent())
            // 복원은 강제 스냅샷으로 직전 본문만큼 늘어난다 — 1바이트 여유로는 못 넘는다
            freeLimit = used + 1
            val before = Ws.snapshot(setup.pid)
            val content = Ws.frameContentGz(setup.pid, setup.did)

            // editor(무제한 plan)가 복원해도 소유자 plan 기준
            for (user in listOf(a, b)) {
                val res = client.restore(user, setup.pid, setup.did, 1, rev)
                assertEquals(HttpStatusCode.PayloadTooLarge, res.status, res.bodyAsText())
                val detail = error(res.bodyAsText(), "QUOTA_EXCEEDED").getValue("detail").jsonObject
                assertEquals(buildJsonObject { put("limitBytes", freeLimit); put("usedBytes", used) }, detail)
            }
            assertEquals(before, Ws.snapshot(setup.pid))
            assertContentEquals(content, Ws.frameContentGz(setup.pid, setup.did))

            // 상한을 풀면 같은 요청이 통과한다(검사가 복원 자체를 막는 것이 아님)
            freeLimit = Long.MAX_VALUE
            assertEquals(HttpStatusCode.OK, client.restore(a, setup.pid, setup.did, 1, rev).status)
        }
    }
}
