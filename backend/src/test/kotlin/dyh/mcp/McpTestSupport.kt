package dyh.mcp

import io.ktor.client.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.http.content.*
import kotlinx.serialization.json.*
import java.io.File
import kotlin.test.assertEquals

/** F6-3 MCP 테스트 공용: `/mcp` JSON-RPC 호출·픽스처 경로 */
object Mcp {
    const val V = McpServer.MODERN

    /** 저장소 루트(Gradle 테스트 작업 폴더 = backend) */
    val repoRoot: File = File("..").canonicalFile

    fun fixture(rel: String): JsonObject = Json.parseToJsonElement(File(repoRoot, "test/fixtures/$rel").readText()).jsonObject

    fun request(method: String, params: JsonObject = JsonObject(emptyMap()), id: Int = 1, version: String = V): JsonObject = buildJsonObject {
        put("jsonrpc", "2.0")
        put("id", id)
        put("method", method)
        put("params", JsonObject(params + ("_meta" to buildJsonObject {
            put(McpServer.META_VERSION, version)
            putJsonObject("io.modelcontextprotocol/clientCapabilities") {}
        })))
    }

    /** 현행 판 헤더를 갖춘 POST. [name]은 Mcp-Name(도구·프롬프트 이름, 리소스 uri) */
    suspend fun HttpClient.mcp(
        pat: String?,
        body: JsonObject,
        name: String? = null,
        headers: Map<String, String?> = emptyMap()
    ): HttpResponse = post("/mcp") {
        if (pat != null) header(HttpHeaders.Authorization, "Bearer $pat")
        val defaults = mapOf(
            "MCP-Protocol-Version" to V,
            "Mcp-Method" to body["method"]?.jsonPrimitive?.content,
            "Mcp-Name" to name
        )
        for ((k, v) in defaults + headers) if (v != null) header(k, v)
        header(HttpHeaders.Accept, "application/json, text/event-stream")
        setBody(TextContent(body.toString(), ContentType.Application.Json))
    }

    /** tools/call → (isError, structuredContent) */
    suspend fun HttpClient.tool(pat: String, name: String, args: JsonObject): Pair<Boolean, JsonObject> {
        val res = mcp(pat, request("tools/call", buildJsonObject {
            put("name", name)
            put("arguments", args)
        }), name = name)
        assertEquals(HttpStatusCode.OK, res.status, res.bodyAsText())
        val result = Json.parseToJsonElement(res.bodyAsText()).jsonObject.getValue("result").jsonObject
        assertEquals("complete", result.getValue("resultType").jsonPrimitive.content)
        val structured = result.getValue("structuredContent").jsonObject
        // 텍스트 블록은 같은 JSON(하위 호환)
        val text = result.getValue("content").jsonArray[0].jsonObject.getValue("text").jsonPrimitive.content
        assertEquals(structured, Json.parseToJsonElement(text))
        return result.getValue("isError").jsonPrimitive.boolean to structured
    }

    fun frameArgs(pid: Any, did: Any, extra: JsonObjectBuilder.() -> Unit = {}) = buildJsonObject {
        put("projectId", pid.toString())
        put("documentId", did.toString())
        put("variantId", "single")
        put("stateId", "default")
        extra()
    }

    fun errorCode(structured: JsonObject): String = structured.getValue("error").jsonObject.getValue("code").jsonPrimitive.content

    fun errorPath(structured: JsonObject): String? =
        (structured.getValue("error").jsonObject["detail"] as? JsonObject)?.get("path")?.jsonPrimitive?.content
}
