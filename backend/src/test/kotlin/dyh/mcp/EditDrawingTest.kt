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
}
