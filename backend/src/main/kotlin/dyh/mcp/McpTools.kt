package dyh.mcp

import dyh.api.ApiException
import dyh.api.Conflict
import dyh.api.ErrorBody
import dyh.api.ErrorEnvelope
import dyh.api.NotFoundException
import dyh.api.ServiceUnavailableException
import dyh.auth.AuthContext
import dyh.workspace.DesignFileDto
import dyh.workspace.DesignFilesPageDto
import dyh.workspace.FileRequests
import dyh.workspace.AssetService
import dyh.workspace.DocumentDto
import dyh.workspace.FrameContent
import dyh.workspace.FrameKey
import dyh.workspace.FramePutRequest
import dyh.workspace.FrameSaveDto
import dyh.workspace.ProjectsResponse
import dyh.workspace.SOURCE_AI
import dyh.workspace.WorkspaceService
import dyh.workspace.rule
import kotlinx.serialization.json.*
import java.time.Clock
import java.util.Base64
import java.util.UUID

/** 도구 하나의 결과: 성공 JSON 또는 공통 에러 본문(`isError: true`, D3) */
class ToolOutcome(val json: JsonElement, val isError: Boolean)

/** 리소스 하나의 내용(text 또는 blob) */
class ResourceContent(val uri: String, val mimeType: String, val text: String? = null, val blob: ByteArray? = null)

class ResourceNotFound(val uri: String) : RuntimeException("resource not found")

class PromptArgumentError(message: String) : RuntimeException(message)

/**
 * MCP 도구·리소스·프롬프트(F6-2 명세 §3.4, MCP-2 §3.3 — 모든 계정 PAT에 같은 9개 도구). 사용자 id는 `/mcp` 인증(PAT)에서만 받는다(불변식 7).
 * 작업공간 서비스 함수를 그대로 써서 권한·404·409·W18 규칙이 REST와 같다. AI 쓰기는 §4 검증 → `saveFrame(source=ai)`.
 */
class McpTools(
    private val workspace: WorkspaceService?,
    private val assets: AssetService?,
    private val clock: Clock = Clock.systemUTC(),
    private val publish: dyh.mcp.publish.PublishQueue? = null
) {
    private val json = Json { encodeDefaults = true; explicitNulls = true }

    private fun ws() = workspace ?: throw ServiceUnavailableException()
    private fun assetSvc() = assets ?: throw ServiceUnavailableException()

    // ── 도구 ──

    data class ToolDef(val name: String, val title: String, val description: String, val inputSchema: JsonObject)

    private fun schema(required: List<String>, props: JsonObjectBuilder.() -> Unit) = buildJsonObject {
        put("type", "object")
        putJsonObject("properties", props)
        if (required.isNotEmpty()) put("required", JsonArray(required.map(::JsonPrimitive)))
        put("additionalProperties", false)
    }

    private fun JsonObjectBuilder.prop(name: String, type: String, description: String, extra: JsonObjectBuilder.() -> Unit = {}) =
        putJsonObject(name) {
            put("type", type)
            put("description", description)
            extra()
        }

    private fun JsonObjectBuilder.frameKeyProps() {
        prop("projectId", "string", "프로젝트 id(UUID, list_projects)") { put("format", "uuid") }
        prop("documentId", "string", "시안 파일 id(UUID, list_design_files·get_design_file)") { put("format", "uuid") }
        prop("variantId", "string", "후보: single(일반 HTML) 또는 A·B·C") {
            put("enum", JsonArray(listOf("single", "A", "B", "C").map(::JsonPrimitive)))
        }
        prop("stateId", "string", "상태 id(일반 HTML은 default)") { put("pattern", FrameContent.STATE_ID.pattern) }
    }

    private fun JsonObjectBuilder.projectIdProp() =
        prop("projectId", "string", "프로젝트 id(UUID, list_projects)") { put("format", "uuid") }

    /** 모든 계정 PAT에 같은 목록·순서(MCP-2 §3.3, B1). 조합 이름 `mcp__drawyourhtml__<도구>`는 64자 이하(H-ARCH-10) */
    val tools: List<ToolDef> = listOf(
        ToolDef(
            "list_projects", "프로젝트 목록",
            "내가 멤버인 drawyourhtml 클라우드 프로젝트 목록(각 projectId·역할 포함). 처음 연결을 확인할 때도 이 도구를 부른다.",
            schema(emptyList()) {}
        ),
        ToolDef(
            "get_document", "대표 문서와 프레임 목록",
            "프로젝트의 대표 문서 하나(documentId·kind·후보·프레임 요약과 revision)만 준다. 여러 시안 파일은 list_design_files를 쓴다.",
            schema(listOf("projectId")) { projectIdProp() }
        ),
        ToolDef(
            "list_design_files", "시안 파일 목록",
            "프로젝트의 시안 파일 목록(documentId·fileKey·제목·종류). 다음 페이지는 nextCursor를 cursor로 보낸다.",
            schema(listOf("projectId")) {
                projectIdProp()
                prop("limit", "integer", "페이지 크기(기본 50)") { put("minimum", 1); put("maximum", 100); put("default", 50) }
                prop("cursor", "string", "같은 프로젝트의 이전 응답 nextCursor") { put("maxLength", 256) }
            }
        ),
        ToolDef(
            "get_design_file", "시안 파일 상세",
            "시안 파일 하나와 그 프레임 목록(variantId·stateId·revision). documentId 또는 fileKey 중 정확히 하나만 보낸다.",
            schema(listOf("projectId")) {
                projectIdProp()
                prop("documentId", "string", "시안 파일 id(fileKey와 함께 보내지 않음)") { put("format", "uuid") }
                prop("fileKey", "string", "파일 키(documentId와 함께 보내지 않음)") { put("pattern", FileRequests.keyPattern.pattern) }
            }
        ),
        ToolDef(
            "read_frame", "프레임 읽기",
            "프레임 하나를 읽는다. scene = drawyourhtml.scene/v1(사용자가 무엇을 바꿨는지 change로 표시, image는 null), " +
                "content = update_frame에 고쳐 보낼 본문, revision = update_frame의 baseRevision.",
            schema(listOf("projectId", "documentId", "variantId", "stateId")) { frameKeyProps() }
        ),
        ToolDef(
            "update_frame", "프레임 고쳐 쓰기",
            "read_frame의 content를 고쳐 새 revision으로 저장한다(source=ai, 직전 상태는 버전 이력에 남아 사용자가 복원할 수 있다). " +
                "board는 바꿀 수 없고 새 리프는 origin=drawn. 409 REVISION_CONFLICT면 read_frame부터 다시 한다(자동 재시도 금지). " +
                "400이면 error.detail.path를 고쳐 다시 보낸다. 같은 saveId 재전송은 같은 본문일 때만 같은 결과를 준다.",
            schema(listOf("projectId", "documentId", "variantId", "stateId", "baseRevision", "saveId", "content")) {
                frameKeyProps()
                prop("baseRevision", "integer", "read_frame이 준 revision") { put("minimum", 1) }
                prop("saveId", "string", "이번 쓰기마다 새 UUID(재전송이면 같은 값)") { put("format", "uuid") }
                prop("content", "object", "고친 프레임 본문 {board, nodes, groups}와 읽은 drawingVersion(리소스 dyh://schema/frame-content 규칙)")
            }
        ),
        ToolDef("publish_design", "HTML 시안 게시",
            "정적 HTML을 렌더해 시안 파일로 게시한다(비동기 — get_publish_status로 확인). 대상은 기존 프로젝트 projectId 또는 " +
                "새 프로젝트 projectName 중 정확히 하나다. projectName은 intent=create에서만 쓰며 같은 이름이 있어도 새 프로젝트를 만든다. " +
                "후보·상태 시안은 expectedKind=spec, 한 장은 expectedKind=single. intent=create는 fileKey·title 필수, " +
                "intent=revise는 documentId·baseDocumentRevision·frames 필수다. /SKILL.md의 정적 HTML 예시를 따른다.",
            schema(listOf("operationId", "intent", "html")) {
                prop("operationId", "string", "멱등 작업 UUID(재시도면 같은 값)") { put("format", "uuid") }
                prop("intent", "string", "create(새 파일: fileKey·title 필수) 또는 revise(재게시: documentId·baseDocumentRevision·frames 필수)") {
                    putJsonArray("enum") { add("create"); add("revise") }
                }
                prop("html", "string", "정적 화면 HTML. 표준 시안은 body의 data-dyh-spec=\"1\" 아래 A·B·C 후보와 상태별 프레임이 필요하다. 스크립트와 인라인 이벤트는 사용하지 않는다.")
                prop("projectId", "string", "게시할 기존 프로젝트 id(projectName과 함께 보내지 않음)") { put("format", "uuid") }
                prop("projectName", "string", "새로 만들 프로젝트 이름 1~100자(intent=create만, projectId와 함께 보내지 않음)") {
                    put("minLength", 1); put("maxLength", 100)
                }
                prop("expectedKind", "string", "게시하려는 문서 종류. 실제 렌더 결과와 다르면 저장 전에 실패한다.") {
                    putJsonArray("enum") { add("spec"); add("single") }
                }
                prop("viewportWidth", "integer", "일반 HTML 폭") { put("minimum", 320); put("maximum", 1920) }
                prop("fileKey", "string", "새 파일 키(intent=create일 때 필수)") { put("pattern", FileRequests.keyPattern.pattern) }
                prop("title", "string", "새 파일 이름(intent=create일 때 필수)")
                prop("documentId", "string", "재게시 문서 UUID(intent=revise일 때 필수)") { put("format", "uuid") }
                prop("baseDocumentRevision", "integer", "기대 리비전(intent=revise일 때 필수)") { put("minimum", 1) }
                prop("frames", "array", "재게시 프레임(intent=revise일 때 필수)") {
                    put("items", schema(listOf("variantId", "stateId")) {
                        prop("variantId", "string", "후보 ID") {
                            putJsonArray("enum") { add("single"); add("A"); add("B"); add("C") }
                        }
                        prop("stateId", "string", "상태 ID") { put("pattern", FrameContent.STATE_ID.pattern) }
                    })
                }
            }),
        ToolDef(
            "get_publish_status", "게시 상태",
            "publish_design으로 접수한 내 작업의 상태(queued·rendering·succeeded·failed·cancelled)와 결과(projectId·documentId·openUrl).",
            schema(listOf("operationId")) { prop("operationId", "string", "작업 UUID") { put("format", "uuid") } }
        ),
        ToolDef(
            "cancel_publish", "게시 취소",
            "아직 끝나지 않은 내 게시 작업을 취소한다. 이미 끝난 작업은 그 결과를 그대로 준다.",
            schema(listOf("operationId")) { prop("operationId", "string", "작업 UUID") { put("format", "uuid") } }
        )
    )

    private fun envelope(e: ApiException): JsonElement =
        json.encodeToJsonElement(ErrorEnvelope.serializer(), ErrorEnvelope(ErrorBody(e.code, e.message, e.detail)))

    /** 알 수 없는 도구면 null(프로토콜 오류 -32602는 호출자가) */
    suspend fun callTool(auth: AuthContext, name: String, args: JsonObject): ToolOutcome? {
        val def = tools.firstOrNull { it.name == name } ?: return null
        val userId = auth.userId
        return try {
            // 스키마 밖 필드·필수 누락은 모든 도구에서 400(MCP-2 §3.3)
            val required = def.inputSchema["required"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty()
            val allowed = def.inputSchema.getValue("properties").jsonObject.keys
            if (args.keys.any { it !in allowed }) argError("arguments", "허용되지 않은 필드예요")
            (required - args.keys).firstOrNull()?.let { argError(it, "필수 필드예요") }
            val result = when (name) {
                "list_projects" -> json.encodeToJsonElement(ProjectsResponse.serializer(), ProjectsResponse(ws().listProjects(userId)))
                "get_document" -> json.encodeToJsonElement(DocumentDto.serializer(), ws().getDocument(userId, uuidArg(args, "projectId")))
                "list_design_files" -> {
                    val pid = uuidArg(args, "projectId")
                    val limit = if ("limit" !in args) 50 else {
                        val value = (args["limit"] as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
                        value?.takeIf { it in 1..100 } ?: argError("limit", "1~100의 정수여야 해요")
                    }
                    val cursor = if ("cursor" in args) stringArg(args, "cursor") else null
                    json.encodeToJsonElement(DesignFilesPageDto.serializer(), ws().listDesignFiles(userId, pid, limit, cursor))
                }
                "get_design_file" -> {
                    val pid = uuidArg(args, "projectId")
                    if (("documentId" in args) == ("fileKey" in args)) argError("documentId", "documentId 또는 fileKey 중 하나만 보내야 해요")
                    val file = if ("fileKey" in args) {
                        val key = stringArg(args, "fileKey")
                        if (!FileRequests.keyPattern.matches(key)) argError("fileKey", "파일 키 형식이 아닙니다")
                        ws().getDesignFileByKey(userId, pid, key)
                    } else {
                        ws().getDesignFile(userId, pid, uuidArg(args, "documentId"))
                    }
                    json.encodeToJsonElement(DesignFileDto.serializer(), file)
                }
                "read_frame" -> readFrame(auth, args)
                "update_frame" -> updateFrame(auth, args)
                "publish_design", "get_publish_status", "cancel_publish" ->
                    (publish ?: throw ServiceUnavailableException(code = "RENDER_UNAVAILABLE")).call(userId, name, args)
                else -> error("도구 처리기가 없습니다: ${def.name}")
            }
            ToolOutcome(result, isError = false)
        } catch (e: ApiException) {
            ToolOutcome(envelope(e), isError = true)
        }
    }

    private fun argError(path: String, reason: String): Nothing = rule(path, reason)

    private fun stringArg(args: JsonObject, key: String): String {
        val p = args[key] as? JsonPrimitive
        if (p == null || !p.isString) argError(key, "문자열이어야 해요")
        return p.content
    }

    private fun uuidArg(args: JsonObject, key: String): UUID {
        val s = stringArg(args, key)
        if (!UUID_RE.matches(s)) argError(key, "UUID 형식이어야 해요")
        return UUID.fromString(s)
    }

    private fun frameKeyArg(args: JsonObject): FrameKey {
        val v = stringArg(args, "variantId")
        if (v !in VARIANTS) argError("variantId", "single·A·B·C 중 하나여야 해요")
        val s = stringArg(args, "stateId")
        if (!FrameContent.STATE_ID.matches(s)) argError("stateId", "영문 소문자·숫자·-로 1~64자여야 해요")
        return FrameKey(v, s)
    }

    private suspend fun readFrame(auth: AuthContext, args: JsonObject): JsonElement {
        val userId = auth.userId
        val pid = uuidArg(args, "projectId")
        val did = uuidArg(args, "documentId")
        val key = frameKeyArg(args)
        // 모든 시안 파일을 다룬다(대표 문서가 아니어도 DOCUMENT_REPLACED 없음, MCP-2 C6)
        val frames = ws().getDesignFile(userId, pid, did).takeIf { it.file.kind == "spec" }?.frames
        val row = ws().getFrame(userId, pid, did, key, documentAccess = true)
        // 해제·파싱·scene 생성은 트랜잭션 밖(불변식 6)
        val content = Json.parseToJsonElement(FrameContent.gunzip(row.contentGz)).jsonObject
        val frame = frames?.firstOrNull { it.variantId == key.variantId && it.stateId == key.stateId }?.let {
            buildJsonObject {
                put("variantId", it.variantId)
                put("stateId", it.stateId)
                put("kind", it.kind)
                put("baseStateId", it.baseStateId)
            }
        }
        return buildJsonObject {
            put("revision", row.revision)
            put("updatedAt", row.updatedAt)
            put("source", row.source)
            put("scene", SceneV1.build(content, clock.instant().toString(), frame) ?: JsonNull)
            // AI 표시는 화면·이력에서만 읽는다(EDIT 명세 §3 EDIT-3 승인)
            put("content", JsonObject(content - "annotations"))
        }
    }

    private suspend fun updateFrame(auth: AuthContext, args: JsonObject): JsonElement {
        val userId = auth.userId
        val pid = uuidArg(args, "projectId")
        val did = uuidArg(args, "documentId")
        val key = frameKeyArg(args)
        val baseP = args["baseRevision"] as? JsonPrimitive
        val base = baseP?.takeIf { !it.isString }?.longOrNull ?: argError("baseRevision", "정수여야 해요")
        if (base < 1) argError("baseRevision", "1 이상이어야 해요")
        val saveId = uuidArg(args, "saveId")
        val content = args["content"] as? JsonObject ?: argError("content", "객체여야 해요")

        // 권한(viewer 403)·문서(409)·프레임(404)을 검증보다 먼저. 같은 revision이면 저장값 기준으로 §4 세부 검증
        val row = ws().getFrame(userId, pid, did, key, writer = true, documentAccess = true)
        if (base > row.revision) {
            throw Conflict(
                "REVISION_CONFLICT",
                "다른 사람이 먼저 저장했습니다.",
                buildJsonObject {
                    put("currentRevision", row.revision)
                    put("updatedAt", row.updatedAt)
                    put("updatedBy", row.updatedBy?.let {
                        buildJsonObject {
                            put("id", it.id)
                            put("displayName", it.displayName)
                        }
                    } ?: JsonNull)
                    put("source", row.source)
                }
            )
        }
        if ("annotations" in content) rule("content.annotations", "AI 표시는 MCP로 바꿀 수 없어요")
        val stored = Json.parseToJsonElement(FrameContent.gunzip(row.contentGz)).jsonObject
        if (row.revision == base) {
            val checked = AiContentValidator.validate(content, stored)
            val missing = assetSvc().missing(userId, pid, checked.refPaths.keys.toList())
            if (missing.isNotEmpty()) rule(checked.refPaths.getValue(missing.first()), "이 프로젝트에 없는 이미지예요")
        }
        // revision이 다르면 saveFrame이 같은 saveId 재생(200) 또는 409를 준다
        // 읽을 때 뺀 AI 표시를 그대로 되붙인다. 그 사이 표시가 바뀌면 revision이 달라 409다
        val merged = JsonObject(content + stored.filterKeys { it == "annotations" })
        val refs = FrameContent.validateFrame(merged, "content")
        val gz = FrameContent.gzip(FrameContent.encode(merged))
        val saved = ws().saveFrame(
            userId, pid, did, key, FramePutRequest(base, saveId, merged), gz, refs,
            source = SOURCE_AI, documentAccess = true, strictReplay = true
        )
        return json.encodeToJsonElement(FrameSaveDto.serializer(), saved)
    }

    // ── 리소스 ──

    data class ResourceDef(val uri: String, val name: String, val title: String, val description: String, val mimeType: String, val file: String)

    val resources: List<ResourceDef> = listOf(
        ResourceDef("dyh://rules/spec-v1", "spec-v1", "표준 시안 규격 dyh-spec v1", "AI가 만드는 3종 시안 HTML 규격(가져오기 규칙·프롬프트)", "text/markdown", "spec-v1.md"),
        ResourceDef("dyh://schema/scene-v1", "scene-v1", "scene/v1 계약", "read_frame의 scene 필드 계약(요구사항 §5)", "text/markdown", "scene-v1.md"),
        ResourceDef("dyh://schema/frame-content", "frame-content", "프레임 본문 쓰기 규칙", "update_frame content의 JSON Schema(서버 검증 규칙 요약)", "application/schema+json", "frame-content.schema.json")
    )

    val assetTemplate = "dyh://projects/{projectId}/assets/{sha256}"

    suspend fun readResource(auth: AuthContext, uri: String): ResourceContent {
        resources.firstOrNull { it.uri == uri }?.let { return ResourceContent(uri, it.mimeType, text = McpText.file(it.file)) }
        val m = ASSET_URI.matchEntire(uri) ?: throw ResourceNotFound(uri)
        val pid = UUID.fromString(m.groupValues[1])
        val (mime, bytes) = try {
            assetSvc().get(auth.userId, pid, m.groupValues[2])
        } catch (_: NotFoundException) {
            throw ResourceNotFound(uri)
        }
        return ResourceContent(uri, mime, blob = bytes)
    }

    // ── 프롬프트 ──

    data class PromptArg(val name: String, val description: String)
    data class PromptDef(val name: String, val title: String, val description: String, val arguments: List<PromptArg>)

    val prompts: List<PromptDef> = listOf(
        PromptDef(
            "make_spec_html", "표준 시안 HTML 만들기", "dyh-spec v1 규격으로 후보 3종 시안 HTML을 만드는 프롬프트",
            listOf(PromptArg("request", "만들 화면과 꼭 넣을 상태"))
        ),
        PromptDef(
            "apply_my_edits", "내 편집을 원본 HTML에 반영", "사용자가 drawyourhtml에서 바꾼 내용(scene/v1 change)을 보고 원본 HTML을 고치는 안내",
            listOf(
                PromptArg("projectId", "프로젝트 id"),
                PromptArg("documentId", "문서 id"),
                PromptArg("variantId", "후보(single·A·B·C)"),
                PromptArg("stateId", "상태 id")
            )
        )
    )

    /** 알 수 없는 프롬프트면 null. 필수 인자가 없으면 [PromptArgumentError] */
    fun getPrompt(name: String, args: Map<String, String>): Pair<String, String>? {
        val def = prompts.firstOrNull { it.name == name } ?: return null
        for (a in def.arguments) if (args[a.name].isNullOrBlank()) throw PromptArgumentError("필수 인자가 없습니다: ${a.name}")
        val text = when (name) {
            "make_spec_html" -> McpText.specPrompt() + "\n\n[요청]: " + args.getValue("request")
            else -> """
                drawyourhtml 프레임에서 사용자가 직접 고친 내용을 원본 HTML에 반영해 줘.
                1. read_frame(projectId=${args["projectId"]}, documentId=${args["documentId"]}, variantId=${args["variantId"]}, stateId=${args["stateId"]})을 부른다.
                2. scene.nodes 중 change.status가 modified인 노드는 change.fields·change.before와 현재 값(bbox·style·text)을 비교해, source.selector가 가리키는 원본 요소를 같은 결과가 되게 고친다.
                3. change.status가 added인 노드는 새 요소로, scene.removed의 노드는 원본에서 지운다. groups는 묶음 의도로 참고한다.
                4. 좌표는 아트보드 CSS px(원점 왼쪽 위)다. 값이 0.5px 안에서 다르면 바뀐 것으로 보지 않는다.
                5. 원본 HTML은 표준 시안 규격(리소스 dyh://rules/spec-v1)을 지킨다. 결과는 HTML 전체 한 덩어리로 준다.
            """.trimIndent()
        }
        return def.description to text
    }

    companion object {
        private val UUID_RE = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
        private val VARIANTS = setOf("single", "A", "B", "C")
        private val ASSET_URI = Regex("^dyh://projects/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/assets/([0-9a-f]{64})$")

        fun base64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)
    }
}

/** 서버 자원 파일(`src/main/resources/mcp/`) */
object McpText {
    private val cache = java.util.concurrent.ConcurrentHashMap<String, String>()

    fun file(name: String): String = cache.getOrPut(name) {
        val stream = McpText::class.java.getResourceAsStream("/mcp/$name") ?: error("자원 파일 없음: $name")
        stream.use { it.readBytes().toString(Charsets.UTF_8) }
    }

    /** 표준 시안 규격 §6 복사할 프롬프트(코드 블록 안) */
    fun specPrompt(): String {
        val doc = file("spec-v1.md")
        val section = doc.substringAfter("## 6. 복사할 프롬프트").substringBefore("\n## ")
        return section.substringAfter("```text\n").substringBefore("\n```")
    }
}
