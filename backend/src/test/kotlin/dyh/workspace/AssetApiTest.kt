// F5-2 명세 §7 WT10·WT18 — 이미지 자산(해시·형식·상한·응답 헤더)·요금제별 소유자 사용량 상한
package dyh.workspace

import dyh.support.TestDb
import dyh.support.TestMember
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
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.*
import kotlinx.serialization.json.*
import org.junit.jupiter.api.BeforeEach
import java.util.UUID
import kotlin.test.*

class AssetApiTest {

    @BeforeEach
    fun clean() {
        TestDb.reset()
    }

    private fun error(text: String, code: String): JsonObject = assertStandardError(text, code)

    private fun webp(seed: String): ByteArray = "RIFF".toByteArray() + byteArrayOf(0, 0, 0, 0) + "WEBPVP8 ".toByteArray() + seed.toByteArray()

    @Test
    fun `WT10 자산 — 해시 불일치·재업로드·형식 판별·크기 상한·누락 조회·응답 헤더`() = testApplication {
        configureApiTestApp()
        val a = TestUser.create("에이")
        val pid = client.createProject(a)
        val png = Ws.png("그림")

        val mismatch = client.putAsset(a, pid, png, hex = "0".repeat(64))
        assertEquals(HttpStatusCode.BadRequest, mismatch.status)
        error(mismatch.bodyAsText(), "ASSET_HASH_MISMATCH")

        val first = client.putAsset(a, pid, png)
        assertEquals(HttpStatusCode.Created, first.status)
        assertEquals(buildJsonObject { put("sha256", Ws.hex(png)); put("size", png.size) }, Ws.body(first.bodyAsText()))
        assertEquals(HttpStatusCode.OK, client.putAsset(a, pid, png).status)
        assertEquals(1L, Ws.count("SELECT count(*) FROM project_assets WHERE project_id = '$pid'"))

        assertEquals(HttpStatusCode.Created, client.putAsset(a, pid, webp("w"), "image/webp").status)
        val svg = "﻿<?xml version=\"1.0\"?>\n<!-- 아이콘 -->\n<svg xmlns=\"http://www.w3.org/2000/svg\"/>".toByteArray()
        assertEquals(HttpStatusCode.Created, client.putAsset(a, pid, svg, "image/svg+xml").status)

        val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 1, 2, 3)
        val unsupported = listOf(
            client.putAsset(a, pid, jpeg, "image/jpeg"),
            client.putAsset(a, pid, Ws.png("거짓 헤더"), "image/webp"),
            client.putAsset(a, pid, "<html><svg/></html>".toByteArray(), "image/svg+xml")
        )
        for (res in unsupported) {
            assertEquals(HttpStatusCode.UnsupportedMediaType, res.status)
            error(res.bodyAsText(), "UNSUPPORTED_MEDIA_TYPE")
        }

        val huge = Ws.png("") + ByteArray(16 * 1024 * 1024 - 7)
        assertEquals(16 * 1024 * 1024 + 1, huge.size)
        val tooBig = client.putAsset(a, pid, huge)
        assertEquals(HttpStatusCode.PayloadTooLarge, tooBig.status)
        assertEquals(16L * 1024 * 1024, error(tooBig.bodyAsText(), "PAYLOAD_TOO_LARGE").getValue("detail").jsonObject.getValue("limitBytes").jsonPrimitive.long)
        assertEquals(3L, Ws.count("SELECT count(*) FROM project_assets WHERE project_id = '$pid'"))

        val absent = "e".repeat(64)
        val missing = client.call(HttpMethod.Post, "/api/v1/projects/$pid/assets/missing", a, buildJsonObject {
            putJsonArray("sha256") { add(absent); add(Ws.hex(png)); add(absent); add(Ws.hex(svg)) }
        })
        assertEquals(HttpStatusCode.OK, missing.status)
        assertEquals(buildJsonObject { putJsonArray("missing") { add(absent) } }, Ws.body(missing.bodyAsText()))
        val badList = client.call(HttpMethod.Post, "/api/v1/projects/$pid/assets/missing", a, buildJsonObject {
            putJsonArray("sha256") { add("sha256:$absent") }
        })
        assertEquals("sha256[0]", error(badList.bodyAsText(), "INVALID_INPUT").getValue("detail").jsonObject.getValue("path").jsonPrimitive.content)

        val read = client.call(HttpMethod.Get, "/api/v1/projects/$pid/assets/${Ws.hex(svg)}", a)
        assertEquals(HttpStatusCode.OK, read.status)
        assertContentEquals(svg, read.readRawBytes())
        assertEquals("image/svg+xml", read.headers[HttpHeaders.ContentType]?.substringBefore(';'))
        assertEquals("private, max-age=31536000, immutable", read.headers[HttpHeaders.CacheControl])
        assertEquals("default-src 'none'; style-src 'unsafe-inline'; sandbox", read.headers["Content-Security-Policy"])
        assertEquals("attachment", read.headers[HttpHeaders.ContentDisposition])
        assertEquals("nosniff", read.headers["X-Content-Type-Options"])

        val none = client.call(HttpMethod.Get, "/api/v1/projects/$pid/assets/$absent", a)
        assertEquals(HttpStatusCode.NotFound, none.status)
        assertEquals("이미지를 찾을 수 없습니다.", error(none.bodyAsText(), "NOT_FOUND").getValue("message").jsonPrimitive.content)
    }

    @Test
    fun `WT18 소유자 plan 상한 — 늘리는 쓰기만 막고 editor가 써도 소유자 기준`() {
        var freeLimit = Long.MAX_VALUE
        testApplication {
            configureApiTestApp(planLimits = { plan ->
                if (plan == Plan.FREE) PlanLimits(maxOwnedProjects = 10, maxOwnerAssetBytes = freeLimit) else PlanLimits.of(plan)
            })
            val free = TestUser.create("무료")
            val rich = TestUser.create("무제한", plan = "unlimited")
            val editor = TestUser.create("편집자") // free plan이지만 무제한 소유자의 프로젝트에 쓴다

            val setup = client.projectWithDoc(free)
            // 이력 1행을 만든다(사용량에 이력도 포함되는지 보려고)
            assertEquals(HttpStatusCode.OK, client.saveFrame(free, setup.pid, setup.did, 1, UUID.randomUUID(),
                Ws.content(setup.bg, listOf(Ws.leaf("n1", "둘째")))).status)
            fun usage() = Ws.count("""
                SELECT (SELECT COALESCE(SUM(size_bytes),0) FROM project_assets WHERE project_id = '${setup.pid}')
                     + (SELECT COALESCE(SUM(content_bytes),0) FROM frames WHERE project_id = '${setup.pid}')
                     + (SELECT COALESCE(SUM(content_bytes),0) FROM frame_history WHERE project_id = '${setup.pid}')
                     + (SELECT COALESCE(SUM(nodes_bytes),0) FROM project_parts WHERE project_id = '${setup.pid}')
            """.trimIndent())
            assertTrue(Ws.history(setup.pid).isNotEmpty())
            val used = usage()
            freeLimit = used + 10 // 거의 찼다
            val before = Ws.snapshot(setup.pid)

            fun assertQuota(res: HttpResponse, text: String, name: String) {
                assertEquals(HttpStatusCode.PayloadTooLarge, res.status, name)
                val detail = error(text, "QUOTA_EXCEEDED").getValue("detail").jsonObject
                assertEquals(buildJsonObject { put("limitBytes", freeLimit); put("usedBytes", used) }, detail, name)
            }
            val bigText = "긴 글자".repeat(400) + UUID.randomUUID()
            val bigContent = Ws.content(setup.bg, (1..30).map { Ws.leaf("n$it", "$bigText-$it") })

            val asset = client.putAsset(free, setup.pid, Ws.png("새 그림 ".repeat(10)))
            assertQuota(asset, asset.bodyAsText(), "R11")
            val frame = client.saveFrame(free, setup.pid, setup.did, 2, UUID.randomUUID(), bigContent)
            assertQuota(frame, frame.bodyAsText(), "R9")
            val doc = client.putDocument(free, setup.pid, Ws.specDoc(UUID.randomUUID(), setup.did, bigContent))
            assertQuota(doc, doc.bodyAsText(), "R7")
            val part = client.call(HttpMethod.Put, "/api/v1/projects/${setup.pid}/parts/${UUID.randomUUID()}", free, buildJsonObject {
                put("name", "큰 파츠")
                put("sourceKind", "selection")
                put("thumbnailAsset", Ws.ref(setup.bg))
                put("width", 10)
                put("height", 10)
                put("nodes", JsonArray((1..30).map { Ws.leaf("n$it", "$bigText-$it") }))
            })
            assertQuota(part, part.bodyAsText(), "R15")
            assertEquals(before, Ws.snapshot(setup.pid))

            // 상한을 사용량 아래로 내려도 줄이는 저장은 통과(같은 사람·10분 안이라 스냅샷 없음 → 순감소)
            freeLimit = used / 2
            val shrink = client.saveFrame(free, setup.pid, setup.did, 2, UUID.randomUUID(), Ws.content(setup.bg, emptyList()))
            assertEquals(HttpStatusCode.OK, shrink.status, shrink.bodyAsText())
            assertTrue(usage() < used)

            // 무제한 소유자 프로젝트: free인 editor가 같은 양을 써도 통과
            val richSetup = client.projectWithDoc(rich, "rich-bg")
            TestMember.insert(richSetup.pid, editor.id, "editor")
            assertEquals(HttpStatusCode.Created, client.putAsset(editor, richSetup.pid, Ws.png("새 그림 ".repeat(10))).status)
            val richContent = Ws.content(richSetup.bg, (1..30).map { Ws.leaf("n$it", "$bigText-$it") })
            assertEquals(HttpStatusCode.OK, client.saveFrame(editor, richSetup.pid, richSetup.did, 1, UUID.randomUUID(), richContent).status)
            assertEquals(HttpStatusCode.OK, client.putDocument(editor, richSetup.pid, Ws.specDoc(UUID.randomUUID(), richSetup.did, richContent)).status)

            // free 소유자 프로젝트의 editor는 소유자(free) 상한을 받는다
            val freeEditor = TestUser.create("무제한 편집자", plan = "unlimited")
            TestMember.insert(setup.pid, freeEditor.id, "editor")
            freeLimit = usage() + 1
            val viaEditor = client.putAsset(freeEditor, setup.pid, Ws.png("편집자 그림 ".repeat(10)))
            assertEquals(HttpStatusCode.PayloadTooLarge, viaEditor.status)
            error(viaEditor.bodyAsText(), "QUOTA_EXCEEDED")
            assertEquals(1L, Ws.count("SELECT count(*) FROM users WHERE id = '${free.id}' AND plan = 'free'"))
            assertEquals(1L, Ws.count("SELECT count(*) FROM projects WHERE id = '${client.createProject(free)}'"))
        }
    }
}
