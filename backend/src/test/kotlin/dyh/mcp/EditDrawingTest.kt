package dyh.mcp

import dyh.api.InvalidInputException
import dyh.workspace.FrameContent
import kotlinx.serialization.json.*
import kotlin.test.*

class EditDrawingTest {
    private val raw = checkNotNull(javaClass.getResource("/edit-drawing.json")).readText()
    private val data = Json.parseToJsonElement(raw).jsonObject

    @Test fun roundTrip() {
        AiContentValidator.validate(data, data)
        val scene = checkNotNull(SceneV1.build(data, "X", null))
        assertEquals(data["nodes"]!!.jsonArray[0].jsonObject["drawing"],
            scene.jsonObject["nodes"]!!.jsonArray[0].jsonObject["drawing"])
        val cleared = JsonObject(data + ("nodes" to JsonArray(emptyList())))
        FrameContent.validateFrame(cleared, "content")
        assertFailsWith<InvalidInputException> { AiContentValidator.validate(cleared, data) }
        assertFailsWith<InvalidInputException> { AiContentValidator.validate(data, cleared) }
        assertFailsWith<InvalidInputException> { FrameContent.requireCompatible(FrameContent.gzip(raw), JsonObject(emptyMap())) }
        assertFailsWith<InvalidInputException> { FrameContent.validateFrame(JsonObject(data - "drawingVersion"), "content") }
        for (bad in listOf("2", "-1", "null", "\"1\"", "1e999")) {
            assertFailsWith<InvalidInputException> {
                FrameContent.validateFrame(Json.parseToJsonElement(raw.replace("0.5", bad)).jsonObject, "content")
            }
        }
    }

    @Test fun `DEF-074 AI에게 주는 본문 규칙이 그리기 본문의 키를 금지하지 않는다`() {
        val schema = Json.parseToJsonElement(checkNotNull(javaClass.getResource("/mcp/frame-content.schema.json")).readText()).jsonObject
        fun keys(o: JsonObject) = o.getValue("properties").jsonObject.keys
        assertEquals(emptySet(), data.keys - keys(schema))
        val leaf = schema.getValue("\$defs").jsonObject.getValue("leaf").jsonObject
        assertEquals(emptySet(), data.getValue("nodes").jsonArray.flatMap { it.jsonObject.keys }.toSet() - keys(leaf))
        // AI 표시는 MCP 입력으로 받지 않는다(EDIT 명세 §3)
        assertFalse("annotations" in keys(schema))
    }
}
