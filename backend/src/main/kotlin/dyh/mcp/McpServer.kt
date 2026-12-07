package dyh.mcp

import dyh.auth.AuthContext
import io.ktor.http.*
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.*
import java.util.Base64

/** `/mcp` 응답 하나: HTTP 상태 + JSON-RPC 본문(알림 수락이면 본문 없음 202) */
class McpHttpResult(val status: HttpStatusCode, val body: JsonElement?)

/**
 * MCP Streamable HTTP 무상태 처리기(F6-2 명세 E2·§3.3). 공식 Kotlin SDK 대신 같은 계약을 수기 JSON-RPC로 구현한다
 * (진행 파일 §1: SDK 0.16.0은 Kotlin 2.4.21 빌드·도구 처리기에서 요청별 인증 주체를 얻는 방법이 문서에 없음).
 *
 * - 현행 2026-07-28: 핸드셰이크 없음. 모든 요청에 `MCP-Protocol-Version`·`Mcp-Method`, 대상 요청엔 `Mcp-Name`, 본문 `_meta`의
 *   판 표기가 헤더와 같아야 한다(다르면 400 `-32020`). `server/discover` 제공, 결과에 `resultType`·`ttlMs`·`cacheScope`.
 * - 직전 판(2025-11-25·2025-06-18·2025-03-26) 클라이언트: `initialize`에 답하되 세션 id를 만들지 않는다(무상태 — 직전 판에서
 *   세션 id는 선택). `notifications/…` 알림은 202.
 * - 지원하지 않는 판 헤더는 400 `-32022` `{supported, requested}`.
 * 세션·GET 스트림·서버→클라이언트 요청이 없어 Cloud Run 단일 인스턴스 제약(F5-1 C2)과 무관하다. 외부 I/O 없음.
 */
class McpServer(private val tools: McpTools, private val version: String = "0.1.0") {
    companion object {
        const val MODERN = "2026-07-28"
        val LEGACY = listOf("2025-11-25", "2025-06-18", "2025-03-26")
        val SUPPORTED = listOf(MODERN) + LEGACY
        /** 헤더가 없는 직전 판 요청은 2025-03-26으로 본다(2025-06-18 규격 전송 절) */
        const val ASSUMED_WITHOUT_HEADER = "2025-03-26"
        const val META_VERSION = "io.modelcontextprotocol/protocolVersion"
        const val PARSE_ERROR = -32700
        const val INVALID_REQUEST = -32600
        const val METHOD_NOT_FOUND = -32601
        const val INVALID_PARAMS = -32602
        const val INTERNAL_ERROR = -32603
        const val HEADER_MISMATCH = -32020
        const val UNSUPPORTED_VERSION = -32022
        private val NAMED = mapOf("tools/call" to "name", "prompts/get" to "name", "resources/read" to "uri")
        private const val TTL_MS = 60_000
        private val B64_SENTINEL = Regex("^=\\?base64\\?(.*)\\?=$")
        private const val INSTRUCTIONS =
            "drawyourhtml 프로젝트를 읽고 고치는 서버다. list_projects → get_document → read_frame 순으로 대상 프레임을 찾고, " +
                "read_frame의 content를 고쳐 update_frame으로 보낸다(baseRevision = 읽은 revision, saveId = 새 UUID). " +
                "409면 다시 read_frame부터, 400이면 error.detail.path를 고친다. 연결 절차는 /SKILL.md."
        private const val PROJECT_INSTRUCTIONS =
            "get_project_context로 연결 ID·프로젝트를 확인하고 list_design_files → get_design_file → read_frame으로 지정 파일을 읽는다. " +
                "첫 프로젝트는 unprovisioned다. /SKILL.md의 정적 HTML을 publish_design에 보내고 후보·상태 시안에는 expectedKind=spec을 지정한다. " +
                "기존 시안을 옮길 때는 원본을 읽어 보존하고 실제 앱 보드와 비교한 뒤 게시한다. " +
                "get_publish_status가 succeeded면 get_design_file로 후보·상태를 확인하고 원본과 게시 보드를 비교한다. " +
                "최신 content에 변경을 적용한 뒤 update_frame을 호출한다. 충돌하면 다시 읽고 변경을 재적용한다."
    }

    private fun rpcError(id: JsonElement?, code: Int, message: String, data: JsonElement? = null) = buildJsonObject {
        put("jsonrpc", "2.0")
        put("id", id ?: JsonNull)
        putJsonObject("error") {
            put("code", code)
            put("message", message)
            if (data != null) put("data", data)
        }
    }

    /** Origin 거절 본문(id 없는 JSON-RPC 오류) */
    fun forbidden(): JsonElement = rpcError(null, INVALID_REQUEST, "Forbidden: Origin")

    /** 중첩이 너무 깊은 본문 */
    fun parseError(): JsonElement = rpcError(null, PARSE_ERROR, "Parse error")

    private fun ok(id: JsonElement, result: JsonObject) = McpHttpResult(HttpStatusCode.OK, buildJsonObject {
        put("jsonrpc", "2.0")
        put("id", id)
        put("result", result)
    })

    private fun fail(status: HttpStatusCode, id: JsonElement?, code: Int, message: String, data: JsonElement? = null) =
        McpHttpResult(status, rpcError(id, code, message, data))

    private fun decodeHeader(v: String?): String? {
        if (v == null) return null
        val m = B64_SENTINEL.matchEntire(v) ?: return v
        return runCatching { Base64.getDecoder().decode(m.groupValues[1]).toString(Charsets.UTF_8) }.getOrNull()
    }

    /** [headers]는 요청 헤더, [bytes]는 상한 안에서 읽은 본문. [auth]는 PAT 인증 맥락에서만 온다 */
    suspend fun handle(headers: Headers, bytes: ByteArray, auth: AuthContext): McpHttpResult {
        val instructions = if (auth.isProjectPat) PROJECT_INSTRUCTIONS else INSTRUCTIONS
        val element = try {
            Json.parseToJsonElement(bytes.toString(Charsets.UTF_8))
        } catch (_: SerializationException) {
            return fail(HttpStatusCode.BadRequest, null, PARSE_ERROR, "Parse error")
        } catch (_: IllegalArgumentException) {
            return fail(HttpStatusCode.BadRequest, null, PARSE_ERROR, "Parse error")
        }
        val msg = element as? JsonObject
            ?: return fail(HttpStatusCode.BadRequest, null, INVALID_REQUEST, "Invalid Request: 일괄 요청은 지원하지 않습니다")
        val idEl = msg["id"]
        val id = idEl?.takeIf { it is JsonPrimitive && it !is JsonNull }
        val method = (msg["method"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        if ((msg["jsonrpc"] as? JsonPrimitive)?.content != "2.0" || method == null) {
            return fail(HttpStatusCode.BadRequest, id, INVALID_REQUEST, "Invalid Request")
        }
        if (idEl != null && id == null) return fail(HttpStatusCode.BadRequest, null, INVALID_REQUEST, "Invalid Request: id")
        val params = when (val p = msg["params"]) {
            null, is JsonNull -> JsonObject(emptyMap())
            is JsonObject -> p
            else -> return fail(HttpStatusCode.BadRequest, id, INVALID_PARAMS, "Invalid params")
        }

        // 직전 판 핸드셰이크: 세션 없이 협상만
        if (method == "initialize") {
            if (id == null) return fail(HttpStatusCode.BadRequest, null, INVALID_REQUEST, "Invalid Request")
            val requested = (params["protocolVersion"] as? JsonPrimitive)?.content
            val chosen = if (requested in LEGACY) requested!! else LEGACY.first()
            return ok(id, buildJsonObject {
                put("protocolVersion", chosen)
                put("capabilities", capabilities())
                put("serverInfo", serverInfo())
                put("instructions", instructions)
            })
        }

        val headerVersion = headers["MCP-Protocol-Version"]
        val version = headerVersion ?: ASSUMED_WITHOUT_HEADER
        if (version !in SUPPORTED) {
            return fail(HttpStatusCode.BadRequest, id, UNSUPPORTED_VERSION, "Unsupported protocol version", buildJsonObject {
                put("supported", JsonArray(SUPPORTED.map(::JsonPrimitive)))
                put("requested", version)
            })
        }
        val modern = version == MODERN
        if (modern) {
            val hm = headers["Mcp-Method"]
            if (hm != method) {
                return fail(HttpStatusCode.BadRequest, id, HEADER_MISMATCH, "Header mismatch: Mcp-Method header value '${hm ?: ""}' does not match body value '$method'")
            }
            NAMED[method]?.let { field ->
                val body = (params[field] as? JsonPrimitive)?.content
                val hn = decodeHeader(headers["Mcp-Name"])
                if (hn == null || hn != body) {
                    return fail(HttpStatusCode.BadRequest, id, HEADER_MISMATCH, "Header mismatch: Mcp-Name header does not match body value")
                }
            }
            val metaVersion = ((params["_meta"] as? JsonObject)?.get(META_VERSION) as? JsonPrimitive)?.content
            if (metaVersion != headerVersion) {
                return fail(HttpStatusCode.BadRequest, id, HEADER_MISMATCH, "Header mismatch: MCP-Protocol-Version header does not match _meta")
            }
        }

        // 알림: 받아들이고 본문 없이 202
        if (id == null) {
            return if (method.startsWith("notifications/")) McpHttpResult(HttpStatusCode.Accepted, null)
            else fail(HttpStatusCode.BadRequest, null, INVALID_REQUEST, "Invalid Request: id가 필요합니다")
        }

        fun result(obj: JsonObjectBuilder.() -> Unit, cacheable: Boolean = false) = ok(id, buildJsonObject {
            obj()
            if (modern) {
                put("resultType", "complete")
                if (cacheable && !auth.isProjectPat) {
                    put("ttlMs", TTL_MS)
                    put("cacheScope", "private")
                }
            }
        })

        return when (method) {
            "ping" -> result({})
            "server/discover" -> result({
                put("supportedVersions", JsonArray(SUPPORTED.map(::JsonPrimitive)))
                put("capabilities", capabilities())
                putJsonObject("_meta") { put("io.modelcontextprotocol/serverInfo", serverInfo()) }
                put("instructions", instructions)
            }, cacheable = true)
            "tools/list" -> result({
                putJsonArray("tools") {
                    for (t in tools.toolList(auth)) addJsonObject {
                        put("name", t.name)
                        put("title", t.title)
                        put("description", t.description)
                        put("inputSchema", t.inputSchema)
                    }
                }
            }, cacheable = true)
            "tools/call" -> {
                val name = (params["name"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                    ?: return fail(HttpStatusCode.OK, id, INVALID_PARAMS, "Invalid params: name")
                val args = when (val a = params["arguments"]) {
                    null, is JsonNull -> JsonObject(emptyMap())
                    is JsonObject -> a
                    else -> return fail(HttpStatusCode.OK, id, INVALID_PARAMS, "Invalid params: arguments")
                }
                val outcome = tools.callTool(auth, name, args)
                    ?: return fail(HttpStatusCode.OK, id, INVALID_PARAMS, "Unknown tool: $name")
                result({
                    putJsonArray("content") {
                        addJsonObject {
                            put("type", "text")
                            put("text", outcome.json.toString())
                        }
                    }
                    if (outcome.json is JsonObject) put("structuredContent", outcome.json)
                    put("isError", outcome.isError)
                })
            }
            "resources/list" -> result({
                putJsonArray("resources") {
                    for (r in tools.resourceList(auth)) addJsonObject {
                        put("uri", r.uri)
                        put("name", r.name)
                        put("title", r.title)
                        put("description", r.description)
                        put("mimeType", r.mimeType)
                    }
                }
            }, cacheable = true)
            "resources/templates/list" -> {
                val template = tools.assetTemplate(auth)
                result({
                    putJsonArray("resourceTemplates") {
                        if (template != null) addJsonObject {
                            put("uriTemplate", template)
                            put("name", "project-asset")
                            put("title", "프로젝트 이미지 자산")
                            put("description", "프레임 본문의 sha256:<hex> 참조가 가리키는 이미지 바이트(배경·이미지 리프·아이콘)")
                        }
                    }
                }, cacheable = true)
            }
            "resources/read" -> {
                val uri = (params["uri"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                    ?: return fail(HttpStatusCode.OK, id, INVALID_PARAMS, "Invalid params: uri")
                val content = try {
                    tools.readResource(auth, uri)
                } catch (_: ResourceNotFound) {
                    return fail(HttpStatusCode.OK, id, INVALID_PARAMS, "Resource not found", buildJsonObject { put("uri", uri) })
                }
                result({
                    putJsonArray("contents") {
                        addJsonObject {
                            put("uri", content.uri)
                            put("mimeType", content.mimeType)
                            if (content.text != null) put("text", content.text)
                            else put("blob", McpTools.base64(content.blob!!))
                        }
                    }
                }, cacheable = true)
            }
            "prompts/list" -> result({
                putJsonArray("prompts") {
                    for (p in if (auth.isProjectPat) emptyList() else tools.prompts) addJsonObject {
                        put("name", p.name)
                        put("title", p.title)
                        put("description", p.description)
                        putJsonArray("arguments") {
                            for (a in p.arguments) addJsonObject {
                                put("name", a.name)
                                put("description", a.description)
                                put("required", true)
                            }
                        }
                    }
                }
            }, cacheable = true)
            "prompts/get" -> {
                val name = (params["name"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                    ?: return fail(HttpStatusCode.OK, id, INVALID_PARAMS, "Invalid params: name")
                val args = (params["arguments"] as? JsonObject).orEmpty()
                    .mapValues { (_, v) -> (v as? JsonPrimitive)?.takeIf { it.isString }?.content ?: "" }
                val prompt = try {
                    if (auth.isProjectPat) null else tools.getPrompt(name, args)
                } catch (e: PromptArgumentError) {
                    return fail(HttpStatusCode.OK, id, INVALID_PARAMS, e.message ?: "Invalid params")
                } ?: return fail(HttpStatusCode.OK, id, INVALID_PARAMS, "Unknown prompt: $name")
                result({
                    put("description", prompt.first)
                    putJsonArray("messages") {
                        addJsonObject {
                            put("role", "user")
                            putJsonObject("content") {
                                put("type", "text")
                                put("text", prompt.second)
                            }
                        }
                    }
                })
            }
            else -> fail(if (modern) HttpStatusCode.NotFound else HttpStatusCode.OK, id, METHOD_NOT_FOUND, "Method not found")
        }
    }

    private fun capabilities() = buildJsonObject {
        putJsonObject("tools") { put("listChanged", false) }
        putJsonObject("resources") {
            put("subscribe", false)
            put("listChanged", false)
        }
        putJsonObject("prompts") { put("listChanged", false) }
    }

    private fun serverInfo() = buildJsonObject {
        put("name", "drawyourhtml")
        put("version", version)
    }
}
