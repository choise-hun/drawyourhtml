// F5-2 명세 §7 WT6~WT9·WT11·WT12 — 프레임 저장 동시성(낙관적 잠금·재생·교체 경합)·이력 스냅샷·본문 검증·본문 상한
package dyh.workspace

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
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import io.ktor.server.testing.*
import io.ktor.utils.io.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import java.time.Duration
import java.util.UUID
import kotlin.test.*

class FrameSyncApiTest {

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    private fun error(text: String, code: String): JsonObject = assertStandardError(text, code)

    @Test
    fun `WT6 저장·충돌·재생 — 같은 base 두 번째는 409, 같은 saveId 재전송은 같은 결과`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val b = TestUser.create("비")
        val setup = client.projectWithDoc(a)
        TestMember.insert(setup.pid, b.id, "editor")

        val s1 = UUID.randomUUID()
        val mine = Ws.content(setup.bg, listOf(Ws.leaf("n1", "A의 수정")))
        val first = client.saveFrame(a, setup.pid, setup.did, 1, s1, mine)
        assertEquals(HttpStatusCode.OK, first.status, first.bodyAsText())
        val firstBody = Ws.body(first.bodyAsText())
        assertEquals(2, firstBody.getValue("revision").jsonPrimitive.long)
        assertEquals("no-store", first.headers[HttpHeaders.CacheControl])

        val theirs = client.saveFrame(b, setup.pid, setup.did, 1, UUID.randomUUID(), Ws.content(setup.bg, listOf(Ws.leaf("n1", "B의 수정"))))
        assertEquals(HttpStatusCode.Conflict, theirs.status)
        val detail = error(theirs.bodyAsText(), "REVISION_CONFLICT").getValue("detail").jsonObject
        assertEquals(setOf("currentRevision", "updatedAt", "updatedBy", "source"), detail.keys)
        assertEquals(2, detail.getValue("currentRevision").jsonPrimitive.long)
        assertEquals(firstBody.getValue("updatedAt"), detail.getValue("updatedAt"))
        val by = detail.getValue("updatedBy").jsonObject
        assertEquals(a.id.toString(), by.getValue("id").jsonPrimitive.content)
        assertEquals("에이", by.getValue("displayName").jsonPrimitive.content)
        assertEquals("user", detail.getValue("source").jsonPrimitive.content)

        val historyBefore = Ws.history(setup.pid).map { it.first }
        val contentBefore = Ws.frameContentGz(setup.pid, setup.did)

        // 응답만 잃은 재시도: 같은 saveId·같은 base → 새 쓰기 없이 같은 결과
        val replay = client.saveFrame(a, setup.pid, setup.did, 1, s1, mine)
        assertEquals(HttpStatusCode.OK, replay.status, replay.bodyAsText())
        assertEquals(firstBody, Ws.body(replay.bodyAsText()))
        assertEquals(2, Ws.frameRevision(setup.pid, setup.did))
        assertEquals(historyBefore, Ws.history(setup.pid).map { it.first })
        assertContentEquals(contentBefore, Ws.frameContentGz(setup.pid, setup.did))

        // 다른 saveId로 같은 base는 재생이 아니다
        val other = client.saveFrame(a, setup.pid, setup.did, 1, UUID.randomUUID(), mine)
        assertEquals(HttpStatusCode.Conflict, other.status)
        error(other.bodyAsText(), "REVISION_CONFLICT")
        assertEquals(2, Ws.frameRevision(setup.pid, setup.did))
        assertContentEquals(contentBefore, Ws.frameContentGz(setup.pid, setup.did))

        // R8은 저장한 본문을 키 순서·숫자 표기 그대로 돌려준다(W15)
        val read = client.call(HttpMethod.Get, Ws.framePath(setup.pid, setup.did), b)
        assertEquals(HttpStatusCode.OK, read.status)
        val readBody = Ws.body(read.bodyAsText())
        assertEquals(mine.toString(), readBody.getValue("content").toString())
        assertTrue(read.bodyAsText().contains("\"y\":20.5"))
        assertEquals(2, readBody.getValue("revision").jsonPrimitive.long)
    }

    @Test
    fun `WT7 같은 base로 동시 10개 저장은 정확히 1개만 성공`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val setup = client.projectWithDoc(a)

        val statuses = coroutineScope {
            (1..10).map { i ->
                async {
                    client.saveFrame(a, setup.pid, setup.did, 1, UUID.randomUUID(), Ws.content(setup.bg, listOf(Ws.leaf("n1", "동시 $i"))))
                }
            }.awaitAll()
        }.map { res ->
            if (res.status == HttpStatusCode.Conflict) error(res.bodyAsText(), "REVISION_CONFLICT")
            res.status
        }
        assertEquals(1, statuses.count { it == HttpStatusCode.OK }, statuses.toString())
        assertEquals(9, statuses.count { it == HttpStatusCode.Conflict }, statuses.toString())
        assertEquals(2, Ws.frameRevision(setup.pid, setup.did))
        // 문서 생성 직후 첫 저장이 생성 본문을 스냅샷으로 남긴다(+1행)
        assertEquals(listOf(1L), Ws.history(setup.pid).map { it.first })
    }

    @Test
    fun `WT8 교체와 옛 문서 저장 경합 — 200 또는 DOCUMENT_REPLACED만, 고아 이력·교착 없음`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val setup = client.projectWithDoc(a)
        var current = setup.did
        repeat(20) { round ->
            val next = UUID.randomUUID()
            val (save, replace) = withTimeout(Duration.ofSeconds(10).toMillis()) {
                coroutineScope {
                    val s = async {
                        client.saveFrame(a, setup.pid, current, 1, UUID.randomUUID(), Ws.content(setup.bg, listOf(Ws.leaf("n1", "저장 $round"))))
                    }
                    val r = async { client.putDocument(a, setup.pid, Ws.singleDoc(next, current, setup.content)) }
                    s.await() to r.await()
                }
            }
            assertEquals(HttpStatusCode.OK, replace.status, "round $round 교체: ${replace.bodyAsText()}")
            when (save.status) {
                HttpStatusCode.OK -> Unit
                HttpStatusCode.Conflict -> {
                    val d = error(save.bodyAsText(), "DOCUMENT_REPLACED").getValue("detail").jsonObject
                    assertEquals(next.toString(), d.getValue("currentDocumentId").jsonPrimitive.content)
                }
                else -> fail("round $round 저장 ${save.status}: ${save.bodyAsText()}")
            }
            assertEquals(if (save.status == HttpStatusCode.OK) 2L else 1L, Ws.frameRevision(setup.pid, current))
            assertEquals(if (save.status == HttpStatusCode.OK) 1L else 0L, Ws.count("SELECT count(*) FROM frame_history WHERE document_id = '$current'"))
            assertEquals(1, Ws.frameRevision(setup.pid, next))
            current = next
        }
        // 옛 문서 id로 읽기·쓰기는 409 DOCUMENT_REPLACED, 현재 문서에 없는 키는 404
        val stale = client.call(HttpMethod.Get, Ws.framePath(setup.pid, setup.did), a)
        assertEquals(HttpStatusCode.Conflict, stale.status)
        error(stale.bodyAsText(), "DOCUMENT_REPLACED")
        val missingKey = client.call(HttpMethod.Get, Ws.framePath(setup.pid, current, "A", "default"), a)
        assertEquals(HttpStatusCode.NotFound, missingKey.status)
        assertEquals("프레임을 찾을 수 없습니다.", error(missingKey.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
    }

    @Test
    fun `WT9 이력은 덮어쓰이기 직전 상태만 간격·작성자 조건으로 남기고 최근 20개만 유지`() {
        val clock = MutableClock()
        testApplication {
            configureApiTestApp(clock = clock)
            val a = TestUser.create("에이")
            val b = TestUser.create("비")
            val setup = client.projectWithDoc(a)
            TestMember.insert(setup.pid, b.id, "editor")
            assertEquals(0, Ws.history(setup.pid).size, "문서 생성은 이력을 만들지 않는다")
            val created = Ws.frameContentGz(setup.pid, setup.did)

            var rev = 1L
            var lastContent = setup.content
            suspend fun save(user: TestUser, text: String) {
                lastContent = Ws.content(setup.bg, listOf(Ws.leaf("n1", text)))
                val res = client.saveFrame(user, setup.pid, setup.did, rev, UUID.randomUUID(), lastContent)
                assertEquals(HttpStatusCode.OK, res.status, res.bodyAsText())
                rev++
            }

            // 같은 시각 연속 25회: 첫 저장만 생성 본문을 스냅샷(①), 나머지 24회는 추가 없음
            repeat(25) { save(a, "A $it") }
            val h1 = Ws.history(setup.pid)
            assertEquals(listOf(1L), h1.map { it.first })
            assertContentEquals(created, h1[0].second)

            // 10분 넘게 지난 뒤 같은 사람의 저장: 직전 내용(A의 25번째, rev 26) 스냅샷(②)
            clock.now = clock.now.plus(Duration.ofMinutes(11))
            save(a, "A 11분 뒤")
            assertEquals(listOf(1L, 26L), Ws.history(setup.pid).map { it.first })

            // 다른 사람이 덮어쓰면 A의 마지막 내용이 그대로 남는다(③)
            val aLast = Ws.frameContentGz(setup.pid, setup.did)
            save(b, "B 덮어씀")
            val h3 = Ws.history(setup.pid)
            assertEquals(listOf(1L, 26L, 27L), h3.map { it.first })
            assertContentEquals(aLast, h3.last().second)

            // 시계 고정, 번갈아 30회: 매번 스냅샷 → 33개 중 오래된 것부터 지워 최근 20개(rev 38~57)
            repeat(30) { i -> save(if (i % 2 == 0) a else b, "번갈아 $i") }
            assertEquals((38L..57L).toList(), Ws.history(setup.pid).map { it.first })
            assertEquals(58, Ws.frameRevision(setup.pid, setup.did))

            val read = client.call(HttpMethod.Get, Ws.framePath(setup.pid, setup.did), a)
            assertEquals(lastContent.toString(), Ws.body(read.bodyAsText()).getValue("content").toString())
        }
    }

    @Test
    fun `WT11 본문 구조 위반은 정확한 path로 400, 없는 자산은 ASSET_MISSING, DB 불변`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val setup = client.projectWithDoc(a)
        val ref = Ws.ref(setup.bg)
        val board = setup.content.getValue("board").jsonObject

        fun with(transform: (MutableMap<String, JsonElement>) -> Unit): JsonObject =
            JsonObject(setup.content.toMutableMap().also(transform))

        val cases: List<Pair<JsonObject, String>> = listOf(
            with { it["board"] = JsonObject(board + ("backgroundDataUrl" to JsonPrimitive("data:image/png;base64,AAAA"))) } to
                "content.board.backgroundDataUrl",
            with { it["nodes"] = JsonArray(listOf(Ws.leaf("n1") { put("imageDataUrl", "data:image/png;base64,AAAA") })) } to
                "content.nodes[0].imageDataUrl",
            with {
                it["nodes"] = JsonArray(listOf(Ws.leaf("n1") {
                    putJsonArray("icons") {
                        addJsonObject {
                            put("asset", ref)
                            putJsonObject("bbox") { put("x", 0) }
                            put("dataUrl", "data:image/svg+xml;charset=utf-8,<svg/>")
                        }
                    }
                }))
            } to "content.nodes[0].icons[0].dataUrl",
            with { it["nodes"] = JsonArray(listOf(Ws.leaf("n1") { put("imageAsset", "https://example.org/x.png") })) } to
                "content.nodes[0].imageAsset",
            with { it["extra"] = JsonPrimitive(1) } to "content.extra",
            with { it["nodes"] = JsonArray((0..5_000).map { i -> Ws.leaf("n$i") }) } to "content.nodes"
        )
        val before = Ws.snapshot(setup.pid)
        for ((content, path) in cases) {
            val res = client.saveFrame(a, setup.pid, setup.did, 1, UUID.randomUUID(), content)
            assertEquals(HttpStatusCode.BadRequest, res.status, path)
            val detail = error(res.bodyAsText(), "INVALID_INPUT").getValue("detail").jsonObject
            assertEquals(path, detail.getValue("path").jsonPrimitive.content)
            assertTrue(detail.getValue("reason").jsonPrimitive.content.isNotBlank())
        }

        val absent = "f".repeat(64)
        val missing = client.saveFrame(a, setup.pid, setup.did, 1, UUID.randomUUID(),
            with { it["nodes"] = JsonArray(listOf(Ws.leaf("n1") { put("imageAsset", Ws.ref(absent)) })) })
        assertEquals(HttpStatusCode.BadRequest, missing.status)
        val missingDetail = error(missing.bodyAsText(), "ASSET_MISSING").getValue("detail").jsonObject
        assertEquals(JsonArray(listOf(JsonPrimitive(absent))), missingDetail.getValue("missing"))

        assertEquals(before, Ws.snapshot(setup.pid))
        assertEquals(1, Ws.frameRevision(setup.pid, setup.did))
    }

    @Test
    fun `WT12 본문 상한 — 길이 헤더는 읽기 전에, 청크는 상한에서 멈추고 413`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val setup = client.projectWithDoc(a)
        val nineMiB = 9L * 1024 * 1024
        val path = Ws.framePath(setup.pid, setup.did)

        // 길이 헤더 9 MiB: 본문을 한 바이트만 보내고 멈춰도 응답이 와야 한다(서버가 읽기 전에 판정)
        val stall = CompletableDeferred<Unit>()
        val declared = withTimeout(10_000) {
            client.put(path) {
                header(HttpHeaders.Authorization, a.bearer)
                setBody(object : OutgoingContent.WriteChannelContent() {
                    override val contentType = ContentType.Application.Json
                    override val contentLength = nineMiB
                    override suspend fun writeTo(channel: ByteWriteChannel) {
                        channel.writeByte('{'.code.toByte())
                        channel.flush()
                        stall.await()
                    }
                })
            }
        }
        stall.complete(Unit)
        assertEquals(HttpStatusCode.PayloadTooLarge, declared.status)
        val d1 = error(declared.bodyAsText(), "PAYLOAD_TOO_LARGE").getValue("detail").jsonObject
        assertEquals(8L * 1024 * 1024, d1.getValue("limitBytes").jsonPrimitive.long)

        // 길이 헤더 없이(청크) 9 MiB: 상한+1바이트에서 멈춘다 — 보낸 양이 9 MiB에 못 미쳐도 응답이 온다
        var written = 0L
        val chunked = withTimeout(20_000) {
            client.put(path) {
                header(HttpHeaders.Authorization, a.bearer)
                setBody(object : OutgoingContent.WriteChannelContent() {
                    override val contentType = ContentType.Application.Json
                    override suspend fun writeTo(channel: ByteWriteChannel) {
                        val chunk = ByteArray(64 * 1024) { ' '.code.toByte() }
                        try {
                            while (written < nineMiB) {
                                channel.writeFully(chunk, 0, chunk.size)
                                written += chunk.size
                            }
                        } catch (_: Exception) {
                            // 서버가 상한에서 읽기를 멈추고 응답하면 쓰기 채널이 닫힐 수 있다
                        }
                    }
                })
            }
        }
        assertEquals(HttpStatusCode.PayloadTooLarge, chunked.status)
        error(chunked.bodyAsText(), "PAYLOAD_TOO_LARGE")
        assertEquals(1, Ws.frameRevision(setup.pid, setup.did))
    }
}
