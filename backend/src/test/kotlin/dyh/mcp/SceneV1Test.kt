// F6-2 명세 §7 A7 — 서버 scene/v1이 scene.mjs와 같은 결과(공용 기대값 test/fixtures/scene/expected.json, Node 쪽은 ai-content-parity.test.js)
package dyh.mcp

import kotlinx.serialization.json.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.fail

class SceneV1Test {

    /** 숫자는 값으로(20 = 20.0), 객체는 키 집합까지 같아야 같다 */
    private fun same(a: JsonElement, b: JsonElement, path: String) {
        when {
            a is JsonObject && b is JsonObject -> {
                assertEquals(a.keys, b.keys, "$path 키")
                for (k in a.keys) same(a.getValue(k), b.getValue(k), "$path.$k")
            }
            a is JsonArray && b is JsonArray -> {
                assertEquals(a.size, b.size, "$path 길이")
                a.indices.forEach { same(a[it], b[it], "$path[$it]") }
            }
            a is JsonPrimitive && b is JsonPrimitive && !a.isString && !b.isString && a !is JsonNull && b !is JsonNull &&
                a.doubleOrNull != null && b.doubleOrNull != null -> assertEquals(a.double, b.double, path)
            else -> if (a != b) fail("$path: $a ≠ $b")
        }
    }

    @Test
    fun `A7 scene_mjs 기대값과 같다(exportedAt·image 제외)`() {
        val input = Mcp.fixture("scene/input.json").getValue("cases").jsonArray
        val expected = Mcp.fixture("scene/expected.json").getValue("cases").jsonArray
        assertEquals(expected.size, input.size)
        input.forEachIndexed { i, c ->
            val o = c.jsonObject
            val frame = o["frame"] as? JsonObject
            val scene = SceneV1.build(o.getValue("content").jsonObject, "X", frame) ?: fail("scene null")
            assertEquals(JsonNull, scene["image"])
            val actual = JsonObject(scene - "exportedAt" - "image")
            same(expected[i].jsonObject.getValue("scene"), actual, o.getValue("name").jsonPrimitive.content)
        }
    }

    @Test
    fun `보드가 없는 빈 프레임은 scene이 null`() {
        val empty = buildJsonObject {
            put("board", JsonNull)
            put("nodes", JsonArray(emptyList()))
            put("groups", JsonArray(emptyList()))
        }
        assertNull(SceneV1.build(empty, "X", null))
    }
}
