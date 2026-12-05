package dyh.workspace

import dyh.api.FORMAT_MESSAGE
import dyh.api.InvalidInputException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.util.UUID

/** 프로젝트 역할. DB·JSON 값은 소문자 */
data class ProjectConnectionContext(
    val connectionId: UUID,
    val state: String,
    val projectId: UUID?,
    val projectName: String?,
    val role: Role?
)

enum class Role(val db: String) {
    OWNER("owner"),
    EDITOR("editor"),
    VIEWER("viewer");

    companion object {
        fun fromDb(value: String): Role = entries.first { it.db == value }
    }
}

data class FrameKey(val variantId: String, val stateId: String)

const val RULE_MESSAGE = "요청 내용이 규칙에 맞지 않습니다."
const val SOURCE_USER = "user"

/** F6-3: MCP(`/mcp`, PAT 인증)로 쓴 본문 */
const val SOURCE_AI = "ai"

/** §4.3·W4 규칙 위반: 400 `INVALID_INPUT` + `detail{path, reason}` */
fun rule(path: String, reason: String): Nothing = throw InvalidInputException(
    RULE_MESSAGE,
    detail = buildJsonObject {
        put("path", path)
        put("reason", reason)
    }
)

/** 형식 오류(필수 필드 없음·타입 틀림): 400 `INVALID_INPUT`, detail 없음 */
fun badFormat(): Nothing = throw InvalidInputException(FORMAT_MESSAGE)

// ── 응답 DTO(§4.2) ──

@Serializable
data class UserRef(val id: String, val displayName: String)

@Serializable
data class ProjectDto(
    val id: String,
    val name: String,
    val role: String,
    val createdAt: String,
    val updatedAt: String,
    val documentId: String?
)

@Serializable
data class ProjectsResponse(val projects: List<ProjectDto>)

@Serializable
data class ActionDto(val leafId: String, val goto: String?, val toast: String?)

@Serializable
data class VariantDto(
    val id: String,
    val label: String,
    val recommended: Boolean,
    val stateIds: List<String>,
    val stateLabels: List<String>
)

@Serializable
data class FrameSummary(
    val variantId: String,
    val stateId: String,
    val label: String,
    val kind: String,
    val baseStateId: String?,
    val actions: List<ActionDto>,
    val revision: Long,
    val updatedAt: String,
    val updatedBy: UserRef?,
    val source: String
)

@Serializable
data class DocumentDto(
    val documentId: String?,
    val kind: String?,
    val specVersion: Int?,
    val variants: List<VariantDto>,
    val updatedAt: String?,
    val frames: List<FrameSummary>
)

@Serializable
data class FrameSaveDto(val revision: Long, val updatedAt: String)

/** R17 `current`: 지금 프레임 머리 */
@Serializable
data class HistoryCurrent(val revision: Long, val updatedAt: String, val updatedBy: UserRef?, val source: String)

/** R17 `items[]`: 덮어쓰이기 직전 본문 스냅샷(본문 제외) */
@Serializable
data class HistoryItem(
    val revision: Long,
    val createdAt: String,
    val author: UserRef?,
    val source: String,
    val contentBytes: Int
)

@Serializable
data class HistoryListDto(val current: HistoryCurrent, val items: List<HistoryItem>)

/** R18 머리. 본문은 해제한 문자열을 다시 파싱하지 않고 잇는다(W15) */
data class HistoryRow(val item: HistoryItem, val contentGz: ByteArray)

@Serializable
data class MissingResponse(val missing: List<String>)

@Serializable
data class AssetPutResponse(val sha256: String, val size: Int)

@Serializable
data class PartSummary(
    val id: String,
    val name: String,
    val sourceKind: String,
    val thumbnailAsset: String,
    val width: Int,
    val height: Int,
    val createdAt: String,
    val createdBy: UserRef?
)

@Serializable
data class PartsResponse(val parts: List<PartSummary>)

/** R8 응답에서 본문을 뺀 머리. 본문은 해제한 문자열을 다시 파싱하지 않고 잇는다(W15) */
data class FrameRow(
    val documentId: UUID,
    val variantId: String,
    val stateId: String,
    val revision: Long,
    val updatedAt: String,
    val updatedBy: UserRef?,
    val source: String,
    val contentGz: ByteArray
)

// ── 요청(§4.2). 모르는 키는 무시한다(본문 `content`의 구조는 FrameContent가 엄격히 본다) ──

data class ProjectCreateRequest(val id: UUID, val name: String)

@Serializable
data class FrameInput(
    val variantId: String,
    val stateId: String,
    val label: String,
    val kind: String,
    val baseStateId: String?,
    val actions: List<ActionDto>,
    val content: JsonObject
)

data class DocumentPutRequest(
    val documentId: UUID,
    val expectedDocumentId: UUID?,
    val kind: String,
    val specVersion: Int?,
    val variants: List<VariantDto>,
    val frames: List<FrameInput>
)

data class FramePutRequest(val baseRevision: Long, val saveId: UUID, val content: JsonObject)

data class PartPutRequest(
    val name: String,
    val sourceKind: String,
    val thumbnailHash: String,
    val width: Int,
    val height: Int,
    val nodes: JsonArray
)

/** JSON 필드 읽기. 없거나 타입이 틀리면 [badFormat] */
internal object Fields {
    fun element(o: JsonObject, key: String): JsonElement = o[key] ?: badFormat()

    fun str(o: JsonObject, key: String): String = asString(element(o, key))

    fun strOrNull(o: JsonObject, key: String): String? {
        val e = o[key] ?: return null
        return if (e is JsonNull) null else asString(e)
    }

    fun asString(e: JsonElement): String {
        val p = e as? JsonPrimitive ?: badFormat()
        if (!p.isString) badFormat()
        return p.content
    }

    fun long(o: JsonObject, key: String): Long {
        val p = element(o, key) as? JsonPrimitive ?: badFormat()
        if (p.isString) badFormat()
        return p.longOrNull ?: badFormat()
    }

    fun int(o: JsonObject, key: String): Int {
        val v = long(o, key)
        if (v < Int.MIN_VALUE || v > Int.MAX_VALUE) badFormat()
        return v.toInt()
    }

    fun intOrNull(o: JsonObject, key: String): Int? {
        val e = o[key] ?: return null
        return if (e is JsonNull) null else int(o, key)
    }

    fun bool(o: JsonObject, key: String): Boolean {
        val p = element(o, key) as? JsonPrimitive ?: badFormat()
        if (p.isString) badFormat()
        return p.booleanOrNull ?: badFormat()
    }

    fun arr(o: JsonObject, key: String): JsonArray = element(o, key) as? JsonArray ?: badFormat()

    fun obj(o: JsonObject, key: String): JsonObject = element(o, key) as? JsonObject ?: badFormat()

    private val UUID_RE = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

    fun uuidOrNull(raw: String): UUID? = if (UUID_RE.matches(raw)) UUID.fromString(raw) else null

    fun uuid(o: JsonObject, key: String): UUID = uuidOrNull(str(o, key)) ?: badFormat()

    fun uuidOrNullField(o: JsonObject, key: String): UUID? = strOrNull(o, key)?.let { uuidOrNull(it) ?: badFormat() }
}

object Requests {
    fun projectCreate(o: JsonObject) = ProjectCreateRequest(id = Fields.uuid(o, "id"), name = name(Fields.str(o, "name")))

    fun rename(o: JsonObject): String = name(Fields.str(o, "name"))

    /** 이름 1~100자(DB `char_length`와 같게 코드 포인트로 센다) */
    fun name(value: String, path: String = "name"): String {
        val n = value.codePointCount(0, value.length)
        if (n < 1 || n > 100) rule(path, "이름은 1~100자여야 합니다")
        return value
    }

    fun action(e: JsonElement): ActionDto {
        val o = e as? JsonObject ?: badFormat()
        return ActionDto(
            leafId = Fields.str(o, "leafId"),
            goto = Fields.strOrNull(o, "goto"),
            toast = Fields.strOrNull(o, "toast")
        )
    }

    fun document(o: JsonObject): DocumentPutRequest {
        val variants = Fields.arr(o, "variants").map { e ->
            val v = e as? JsonObject ?: badFormat()
            VariantDto(
                id = Fields.str(v, "id"),
                label = Fields.str(v, "label"),
                recommended = Fields.bool(v, "recommended"),
                stateIds = Fields.arr(v, "stateIds").map(Fields::asString),
                stateLabels = Fields.arr(v, "stateLabels").map(Fields::asString)
            )
        }
        val frames = Fields.arr(o, "frames").map { e ->
            val f = e as? JsonObject ?: badFormat()
            FrameInput(
                variantId = Fields.str(f, "variantId"),
                stateId = Fields.str(f, "stateId"),
                label = Fields.str(f, "label"),
                kind = Fields.str(f, "kind"),
                baseStateId = Fields.strOrNull(f, "baseStateId"),
                actions = Fields.arr(f, "actions").map(::action),
                content = Fields.obj(f, "content")
            )
        }
        return DocumentPutRequest(
            documentId = Fields.uuid(o, "documentId"),
            expectedDocumentId = Fields.uuidOrNullField(o, "expectedDocumentId"),
            kind = Fields.str(o, "kind"),
            specVersion = Fields.intOrNull(o, "specVersion"),
            variants = variants,
            frames = frames
        )
    }

    fun framePut(o: JsonObject): FramePutRequest {
        val base = Fields.long(o, "baseRevision")
        if (base < 1) rule("baseRevision", "1 이상이어야 합니다")
        return FramePutRequest(baseRevision = base, saveId = Fields.uuid(o, "saveId"), content = Fields.obj(o, "content"))
    }

    /** R19: 본문은 받지 않는다(서버가 스냅샷에서 복사) */
    fun restore(o: JsonObject): Pair<Long, UUID> {
        val base = Fields.long(o, "baseRevision")
        if (base < 1) rule("baseRevision", "1 이상이어야 합니다")
        return base to Fields.uuid(o, "saveId")
    }

    fun partPut(o: JsonObject): PartPutRequest {
        val sourceKind = Fields.str(o, "sourceKind")
        if (sourceKind != "html" && sourceKind != "selection") rule("sourceKind", "html 또는 selection이어야 합니다")
        val width = Fields.int(o, "width")
        val height = Fields.int(o, "height")
        if (width <= 0) rule("width", "0보다 커야 합니다")
        if (height <= 0) rule("height", "0보다 커야 합니다")
        return PartPutRequest(
            name = name(Fields.str(o, "name")),
            sourceKind = sourceKind,
            thumbnailHash = FrameContent.ref(o["thumbnailAsset"], "thumbnailAsset"),
            width = width,
            height = height,
            nodes = Fields.element(o, "nodes") as? JsonArray ?: rule("nodes", "배열이어야 합니다")
        )
    }

    /** R10: 1~1,000개, 형식 검사 후 중복 제거(요청 순서 유지) */
    fun missing(o: JsonObject): List<String> {
        val raw = Fields.arr(o, "sha256").map(Fields::asString)
        if (raw.isEmpty() || raw.size > 1000) rule("sha256", "1~1,000개여야 합니다")
        raw.forEachIndexed { i, h -> if (!FrameContent.HEX.matches(h)) rule("sha256[$i]", "sha256 hex 형식이 아닙니다") }
        return raw.distinct()
    }
}

@Serializable
data class FileSummaryDto(
    val projectId: String, val documentId: String, val fileKey: String, val title: String, val kind: String,
    val documentRevision: Long, val createdAt: String, val updatedAt: String, val source: String
)

@Serializable
data class DesignFileDto(
    val file: FileSummaryDto, val specVersion: Int?, val variants: List<VariantDto>, val frames: List<FrameSummary>
)

@Serializable
data class DesignFilesPageDto(val documents: List<FileSummaryDto>, val nextCursor: String?)

@Serializable
data class FileResponse(val file: FileSummaryDto)

data class CreateDesignFileResult(val file: DesignFileDto, val created: Boolean)
data class DesignFileCreateRequest(
    val operationId: UUID, val fileKey: String, val title: String, val document: PreparedDocument, val hash: ByteArray
)
data class DesignFileRenameRequest(val operationId: UUID, val baseDocumentRevision: Long, val title: String)

object FileRequests {
    internal val keyPattern = Regex("^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
    internal fun title(body: JsonObject): String {
        val raw = Fields.str(body, "title")
        if (raw.any(Char::isISOControl)) rule("title", "제어문자를 포함할 수 없습니다")
        return Requests.name(raw.trim(), "title")
    }

    private fun canonical(e: JsonElement): JsonElement = when (e) {
        is JsonObject -> JsonObject(e.toSortedMap().mapValues { canonical(it.value) })
        is JsonArray -> JsonArray(e.map(::canonical))
        else -> e
    }

    internal fun hash(text: String): ByteArray =
        java.security.MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))

    fun create(body: JsonObject): DesignFileCreateRequest {
        if (body.keys != setOf("operationId", "documentId", "fileKey", "title", "kind", "specVersion", "variants", "frames")) badFormat()
        val operation = Fields.uuid(body, "operationId")
        val key = Fields.str(body, "fileKey")
        if (!keyPattern.matches(key)) rule("fileKey", "파일 키 형식이 아닙니다")
        val title = title(body)
        for (element in Fields.arr(body, "frames")) {
            val frame = element as? JsonObject ?: badFormat()
            Fields.element(frame, "baseStateId")
            for (action in Fields.arr(frame, "actions")) {
                val obj = action as? JsonObject ?: badFormat()
                Fields.element(obj, "goto")
                Fields.element(obj, "toast")
            }
        }
        val doc = FrameContent.prepareDocument(Requests.document(body))
        val normalized = buildJsonObject {
            put("documentId", doc.req.documentId.toString())
            put("fileKey", key)
            put("title", title)
            put("kind", doc.req.kind)
            put("specVersion", doc.req.specVersion)
            put("variants", Json.encodeToJsonElement(doc.req.variants))
            put("frames", Json.encodeToJsonElement(doc.frames.map { it.input }))
        }
        return DesignFileCreateRequest(operation, key, title, doc, hash("create:" + canonical(normalized)))
    }

    fun rename(body: JsonObject): DesignFileRenameRequest {
        if (body.keys != setOf("operationId", "baseDocumentRevision", "title")) badFormat()
        val base = Fields.long(body, "baseDocumentRevision")
        if (base < 1) rule("baseDocumentRevision", "1 이상이어야 합니다")
        return DesignFileRenameRequest(Fields.uuid(body, "operationId"), base, title(body))
    }
}

/** 재게시와 이력 복원에서 선택한 프레임을 합쳐 최종 상태 집합을 검사한다. */
internal val emptyFrameContent =
    Json.parseToJsonElement("""{"board":null,"nodes":[],"groups":[]}""").jsonObject

internal fun mergedVariants(
    current: DesignFileDto,
    replacements: List<FrameInput>,
): List<VariantDto> {
    val frames =
        current.frames
            .associate {
                FrameKey(it.variantId, it.stateId) to
                    FrameInput(
                        it.variantId,
                        it.stateId,
                        it.label,
                        it.kind,
                        it.baseStateId,
                        it.actions,
                        emptyFrameContent,
                    )
            }
            .toMutableMap()
    for (f in replacements) frames[FrameKey(f.variantId, f.stateId)] =
        f.copy(content = emptyFrameContent)
    val variants =
        current.variants.map { v ->
            val labels = v.stateIds.zip(v.stateLabels).toMap(LinkedHashMap())
            replacements.filter { it.variantId == v.id }.forEach { labels[it.stateId] = it.label }
            v.copy(stateIds = labels.keys.toList(), stateLabels = labels.values.toList())
        }
    for ((key, f) in frames) if (
        f.actions.any { it.goto != null && FrameKey(key.variantId, it.goto) !in frames }
    ) {
        rule("actions", "같은 후보에 없는 이동 대상입니다")
    }
    FrameContent.validateDocument(
        DocumentPutRequest(
            UUID.fromString(current.file.documentId),
            null,
            current.file.kind,
            current.specVersion,
            variants,
            frames.values.toList(),
        )
    )
    return variants
}
