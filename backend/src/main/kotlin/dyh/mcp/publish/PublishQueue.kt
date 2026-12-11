package dyh.mcp.publish

import dyh.api.*
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.change
import dyh.db.first
import dyh.mcp.RateLimited
import dyh.workspace.*
import java.util.UUID
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.Database

/** 게시 작업 키는 `(user, operation)`이다(MCP-2 §3.4). 다른 사용자의 같은 operationId는 서로 보이지 않는다 */
internal data class Lease(
    val operation: UUID,
    val user: UUID,
    val attempt: Int,
    val payload: JsonObject,
)

/** 기존 프로젝트 대상이면 그 id, 새 프로젝트(`projectName`)면 null */
internal fun Lease.targetProject(): UUID? = payload["projectId"]?.let { UUID.fromString(it.jsonPrimitive.content) }

internal class LostLease : RuntimeException()

internal const val OWNED =
    "user_id=? AND operation_id=? AND state='rendering' AND attempt=? AND lease_until>clock_timestamp()"

internal fun response(
    id: UUID,
    state: String,
    project: UUID? = null,
    document: UUID? = null,
    revision: Long? = null,
    url: String? = null,
    warnings: JsonArray = JsonArray(emptyList()),
    error: JsonObject? = null,
) = buildJsonObject {
    put("operationId", id.toString())
    put("status", state)
    put("projectId", project?.toString())
    put("documentId", document?.toString())
    put("documentRevision", revision)
    put("openUrl", url)
    put("warnings", warnings)
    put("error", error ?: JsonNull)
}

/** 대상 프로젝트 — 기존 `projectId` 또는 새 프로젝트 `projectName` 중 정확히 하나(MCP-2 §3.4) */
private val TARGET_KEYS = setOf("projectId", "projectName")

internal fun normalize(input: JsonObject): JsonObject {
    val intent = Fields.str(input, "intent")
    val common = setOf("operationId", "html", "intent")
    val keys =
        when (intent) {
            "create" -> setOf("fileKey", "title")
            "revise" -> setOf("documentId", "baseDocumentRevision", "frames")
            else -> rule("intent", "create 또는 revise여야 합니다")
        }
    val hasProjectId = "projectId" in input
    val hasProjectName = "projectName" in input
    if (hasProjectId == hasProjectName)
        rule("projectId", "projectId(기존 프로젝트) 또는 projectName(새 프로젝트) 중 하나만 보내야 합니다")
    if (hasProjectName && intent == "revise")
        rule("projectName", "새 프로젝트(projectName)는 intent=create에서만 쓸 수 있습니다")
    if (input.keys - setOf("viewportWidth", "expectedKind") - TARGET_KEYS != common + keys) badFormat()
    val html = Fields.str(input, "html")
    if (html.toByteArray().size > 5 * 1024 * 1024) throw payloadTooLarge(5L * 1024 * 1024)
    val width = if ("viewportWidth" in input) Fields.int(input, "viewportWidth") else 1440
    if (width !in 320..1920) rule("viewportWidth", "320~1920 정수여야 합니다")
    val expectedKind = if ("expectedKind" in input) Fields.str(input, "expectedKind") else null
    if (expectedKind != null && expectedKind !in setOf("single", "spec"))
        rule("expectedKind", "single 또는 spec이어야 합니다")
    return buildJsonObject {
        put("operationId", Fields.uuid(input, "operationId").toString())
        put("intent", intent)
        put("html", html)
        put("viewportWidth", width)
        if (expectedKind != null) put("expectedKind", expectedKind)
        if (hasProjectId) {
            val pid = Fields.uuidOrNull(Fields.str(input, "projectId")) ?: rule("projectId", "UUID여야 합니다")
            put("projectId", pid.toString())
        } else {
            put("projectName", Requests.name(Fields.str(input, "projectName").trim(), "projectName"))
        }
        if (intent == "create") {
            val key = Fields.str(input, "fileKey")
            if (!FileRequests.keyPattern.matches(key)) rule("fileKey", "파일 키 형식이 아닙니다")
            put("fileKey", key)
            put("title", FileRequests.title(input))
        } else {
            put("documentId", Fields.uuid(input, "documentId").toString())
            val base = Fields.long(input, "baseDocumentRevision")
            if (base < 1) rule("baseDocumentRevision", "1 이상이어야 합니다")
            put("baseDocumentRevision", base)
            val seen = mutableSetOf<FrameKey>()
            val frames =
                Fields.arr(input, "frames").map {
                    val f = it as? JsonObject ?: badFormat()
                    if (f.keys != setOf("variantId", "stateId")) badFormat()
                    val key = FrameKey(Fields.str(f, "variantId"), Fields.str(f, "stateId"))
                    if (
                        (key.variantId !in FrameContent.VARIANT_IDS && key.variantId != "single") ||
                            (!FrameContent.STATE_ID.matches(key.stateId) ||
                                (key.variantId == "single" && key.stateId != "default")) ||
                            !seen.add(key)
                    )
                        rule("frames", "올바른 고유 프레임 키가 필요합니다")
                    buildJsonObject {
                        put("variantId", key.variantId)
                        put("stateId", key.stateId)
                    }
                }
            if (frames.isEmpty() || frames.size > 12) rule("frames", "프레임은 1~12개여야 합니다")
            put("frames", JsonArray(frames))
        }
    }
}

class PublishQueue(
    private val db: Database,
    private val workspace: WorkspaceService,
    private val origin: String?,
) {
    internal fun appOrigin() =
        origin?.takeIf {
            val uri =
                try {
                    java.net.URI(it)
                } catch (_: java.net.URISyntaxException) {
                    return@takeIf false
                }
            uri.scheme in setOf("http", "https") &&
                uri.host != null &&
                uri.rawUserInfo == null &&
                uri.rawPath.isEmpty() &&
                uri.rawQuery == null &&
                uri.rawFragment == null
        } ?: throw ServiceUnavailableException(code = "RENDER_UNAVAILABLE")

    /** `publish_design`·`get_publish_status`·`cancel_publish`. 소유자는 PAT의 사용자 id뿐이다(불변식 7) */
    suspend fun call(user: UUID, tool: String, args: JsonObject): JsonObject {
        appOrigin()
        val id = Fields.uuid(args, "operationId")
        val payload = if (tool == "publish_design") normalize(args) else null
        val hash = payload?.let { FileRequests.hash(it.toString()) }
        val detail = buildJsonObject { put("operationId", id.toString()) }
        val target = payload?.get("projectId")?.let { UUID.fromString(it.jsonPrimitive.content) }
        return dbQuery(db) {
            // 잠금 순서: 프로젝트 → 사용자 접수 잠금 → 작업 행(작업자 쓰기는 advisory lock을 잡지 않아 교착 없음)
            if (target != null) {
                lockProject(target)
                requireWriter(target, user)
            }
            if (payload != null) {
                first(
                    "SELECT pg_advisory_xact_lock(hashtext('publish_admission'), hashtext(?))",
                    user.toString(),
                ) {
                    true
                }
            }
            val existing =
                first(
                    """SELECT state,request_hash,result,
                terminal_at <= clock_timestamp()-interval '7 days' AS expired
                FROM agent_publish_jobs WHERE user_id=? AND operation_id=? FOR UPDATE""",
                    user,
                    id,
                ) { rs ->
                    if (rs.getBoolean("expired"))
                        throw Conflict("OPERATION_RESULT_EXPIRED", "작업 상세 보존 기간이 지났습니다.", detail)
                    if (hash != null && !hash.contentEquals(rs.getBytes("request_hash")))
                        throw Conflict("OPERATION_CONFLICT", "다른 내용으로 접수된 작업입니다.", detail)
                    val state = rs.getString("state")
                    if (tool == "cancel_publish" && state in setOf("queued", "rendering")) {
                        val result = response(id, "cancelled")
                        change(
                            """UPDATE agent_publish_jobs SET state='cancelled',payload=NULL,lease_until=NULL,
                        result=?::jsonb,updated_at=clock_timestamp(),terminal_at=clock_timestamp()
                        WHERE user_id=? AND operation_id=?""",
                            result.toString(),
                            user,
                            id,
                        )
                        change(
                            "DELETE FROM agent_publish_assets WHERE user_id=? AND operation_id=?",
                            user,
                            id,
                        )
                        result
                    } else
                        rs.getString("result")?.let { Json.parseToJsonElement(it).jsonObject }
                            ?: response(id, state)
                }
            if (existing != null) return@dbQuery existing
            if (payload == null) throw NotFoundException()
            val active =
                first(
                    "SELECT count(*) FROM agent_publish_jobs WHERE user_id=? AND payload IS NOT NULL",
                    user,
                ) {
                    it.getInt(1)
                }
            if (active != null && active >= 2) throw RateLimited()
            // PostgreSQL JSONB cannot represent U+0000 in a string. Preserve the exact HTML bytes.
            val stored =
                JsonObject(
                    (payload - "html") +
                        ("htmlBase64" to
                            JsonPrimitive(
                                java.util.Base64.getEncoder()
                                    .encodeToString(Fields.str(payload, "html").toByteArray())
                            ))
                )
            change(
                """INSERT INTO agent_publish_jobs(user_id,operation_id,request_hash,state,payload)
                VALUES(?,?,?,'queued',?::jsonb)""",
                user,
                id,
                hash,
                stored.toString(),
            )
            response(id, "queued")
        }
    }

    internal suspend fun acquire(): Lease? =
        dbQuery(db) {
            change(
                "UPDATE agent_publish_jobs SET result=NULL WHERE result IS NOT NULL AND terminal_at <= clock_timestamp()-interval '7 days'"
            )
            val lease =
                first(
                    """SELECT operation_id,user_id,attempt,payload FROM agent_publish_jobs
            WHERE state='queued' OR lease_until<=clock_timestamp() ORDER BY created_at
            LIMIT 1 FOR UPDATE SKIP LOCKED"""
                ) { rs ->
                    val stored = Json.parseToJsonElement(rs.getString(4)).jsonObject
                    val html =
                        java.util.Base64.getDecoder()
                            .decode(Fields.str(stored, "htmlBase64"))
                            .decodeToString()
                    Lease(
                        rs.getObject(1, UUID::class.java),
                        rs.getObject(2, UUID::class.java),
                        rs.getInt(3) + 1,
                        JsonObject((stored - "htmlBase64") + ("html" to JsonPrimitive(html))),
                    )
                } ?: return@dbQuery null
            change(
                "DELETE FROM agent_publish_assets WHERE user_id=? AND operation_id=?",
                lease.user,
                lease.operation,
            )
            if (lease.attempt > 2) {
                val result =
                    failure(lease, ServiceUnavailableException(code = "RENDER_UNAVAILABLE"))
                change(
                    """UPDATE agent_publish_jobs SET state='failed',result=?::jsonb,payload=NULL,lease_until=NULL,
                terminal_at=clock_timestamp(),updated_at=clock_timestamp() WHERE user_id=? AND operation_id=?""",
                    result.toString(),
                    lease.user,
                    lease.operation,
                )
                return@dbQuery null
            }
            change(
                """UPDATE agent_publish_jobs SET state='rendering',attempt=?,lease_until=clock_timestamp()+interval '60 seconds',
            updated_at=clock_timestamp() WHERE user_id=? AND operation_id=?""",
                lease.attempt,
                lease.user,
                lease.operation,
            )
            lease
        }

    /** 렌더 중 주기 확인: 리스가 살아 있고, 기존 프로젝트 대상이면 아직 쓰기 권한이 있는지(회수 시 404/403) */
    internal suspend fun active(job: Lease) =
        dbQuery(db) {
            if (
                first(
                    "SELECT 1 FROM agent_publish_jobs WHERE $OWNED",
                    job.user,
                    job.operation,
                    job.attempt,
                ) {
                    true
                } != true
            )
                return@dbQuery false
            job.targetProject()?.let { requireWriter(it, job.user) }
            true
        }

    internal fun finish(job: Lease, result: JsonObject) {
        change(
            "DELETE FROM agent_publish_assets WHERE user_id=? AND operation_id=? AND attempt=?",
            job.user,
            job.operation,
            job.attempt,
        )
        if (
            change(
                """UPDATE agent_publish_jobs SET state=?,payload=NULL,result=?::jsonb,lease_until=NULL,
            terminal_at=clock_timestamp(),updated_at=clock_timestamp() WHERE $OWNED""",
                Fields.str(result, "status"),
                result.toString(),
                job.user,
                job.operation,
                job.attempt,
            ) != 1
        )
            throw LostLease()
    }

    private fun failure(job: Lease, e: ApiException) =
        response(
            job.operation,
            "failed",
            error =
                buildJsonObject {
                    put("code", e.code)
                    put("message", e.message)
                    put("detail", e.detail ?: JsonNull)
                },
        )

    internal suspend fun fail(job: Lease, e: ApiException) =
        dbQuery(db) { finish(job, failure(job, e)) }
}
