package dyh.mcp.publish

import dyh.api.*
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.AgentConnectionsTable
import dyh.db.change
import dyh.db.first
import dyh.mcp.RateLimited
import dyh.workspace.*
import java.util.UUID
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.Database

internal data class Lease(
    val connection: UUID,
    val operation: UUID,
    val user: UUID,
    val attempt: Int,
    val payload: JsonObject,
)

internal class LostLease : RuntimeException()

internal const val OWNED =
    "connection_id=? AND operation_id=? AND state='rendering' AND attempt=? AND lease_until>clock_timestamp()"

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

internal fun normalize(input: JsonObject): JsonObject {
    val intent = Fields.str(input, "intent")
    val common = setOf("operationId", "html", "intent")
    val keys =
        when (intent) {
            "create" -> setOf("fileKey", "title")
            "revise" -> setOf("documentId", "baseDocumentRevision", "frames")
            else -> rule("intent", "create 또는 revise여야 합니다")
        }
    if (input.keys - setOf("viewportWidth", "expectedKind") != common + keys) badFormat()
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

    suspend fun call(user: UUID, token: UUID, tool: String, args: JsonObject): JsonObject {
        appOrigin()
        val id = Fields.uuid(args, "operationId")
        val payload = if (tool == "publish_design") normalize(args) else null
        val hash = payload?.let { FileRequests.hash(it.toString()) }
        val detail = buildJsonObject { put("operationId", id.toString()) }
        val submitting = payload != null
        suspend fun attempt() = dbQuery(db) {
            val initial = workspace.projectConnection(user, token)
            val initialProject = initial[AgentConnectionsTable.projectId]
            if (submitting && initialProject != null) lockProject(initialProject)
            val c = if (submitting) workspace.projectConnection(user, token, lock = true) else initial
            val connection = c[AgentConnectionsTable.id]
            val pid = c[AgentConnectionsTable.projectId]
            if (submitting && pid != initialProject) return@dbQuery null
            if (pid != null) {
                if (submitting) requireWriter(pid, user) else requireMember(pid, user)
            } else if (c[AgentConnectionsTable.boundAt] != null) throw projectNotFound()
            val existing =
                first(
                    """SELECT state,request_hash,result,
                terminal_at <= clock_timestamp()-interval '7 days' AS expired
                FROM agent_publish_jobs WHERE connection_id=? AND operation_id=? FOR UPDATE""",
                    connection,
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
                        WHERE connection_id=? AND operation_id=?""",
                            result.toString(),
                            connection,
                            id,
                        )
                        change(
                            "DELETE FROM agent_publish_assets WHERE connection_id=? AND operation_id=?",
                            connection,
                            id,
                        )
                        result
                    } else
                        rs.getString("result")?.let { Json.parseToJsonElement(it).jsonObject }
                            ?: response(id, state)
                }
            if (existing != null) return@dbQuery existing
            if (payload == null) throw projectNotFound()
            if (pid == null && Fields.str(payload, "intent") == "revise") throw projectNotFound()
            val active =
                first(
                    "SELECT count(*) FROM agent_publish_jobs WHERE connection_id=? AND payload IS NOT NULL",
                    connection,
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
                """INSERT INTO agent_publish_jobs(connection_id,operation_id,user_id,request_hash,state,payload)
                VALUES(?,?,?,?,'queued',?::jsonb)""",
                connection,
                id,
                user,
                hash,
                stored.toString(),
            )
            response(id, "queued")
        }
        // A first publish can bind the connection while we wait for its lock.
        return attempt() ?: attempt() ?: throw projectNotFound()
    }

    internal suspend fun acquire(): Lease? =
        dbQuery(db) {
            change(
                "UPDATE agent_publish_jobs SET result=NULL WHERE result IS NOT NULL AND terminal_at <= clock_timestamp()-interval '7 days'"
            )
            val lease =
                first(
                    """SELECT connection_id,operation_id,user_id,attempt,payload FROM agent_publish_jobs
            WHERE state='queued' OR lease_until<=clock_timestamp() ORDER BY created_at
            LIMIT 1 FOR UPDATE SKIP LOCKED"""
                ) { rs ->
                    val stored = Json.parseToJsonElement(rs.getString(5)).jsonObject
                    val html =
                        java.util.Base64.getDecoder()
                            .decode(Fields.str(stored, "htmlBase64"))
                            .decodeToString()
                    Lease(
                        rs.getObject(1, UUID::class.java),
                        rs.getObject(2, UUID::class.java),
                        rs.getObject(3, UUID::class.java),
                        rs.getInt(4) + 1,
                        JsonObject((stored - "htmlBase64") + ("html" to JsonPrimitive(html))),
                    )
                } ?: return@dbQuery null
            change(
                "DELETE FROM agent_publish_assets WHERE connection_id=? AND operation_id=?",
                lease.connection,
                lease.operation,
            )
            if (lease.attempt > 2) {
                val result =
                    failure(lease, ServiceUnavailableException(code = "RENDER_UNAVAILABLE"))
                change(
                    """UPDATE agent_publish_jobs SET state='failed',result=?::jsonb,payload=NULL,lease_until=NULL,
                terminal_at=clock_timestamp(),updated_at=clock_timestamp() WHERE connection_id=? AND operation_id=?""",
                    result.toString(),
                    lease.connection,
                    lease.operation,
                )
                return@dbQuery null
            }
            change(
                """UPDATE agent_publish_jobs SET state='rendering',attempt=?,lease_until=clock_timestamp()+interval '60 seconds',
            updated_at=clock_timestamp() WHERE connection_id=? AND operation_id=?""",
                lease.attempt,
                lease.connection,
                lease.operation,
            )
            lease
        }

    internal suspend fun active(job: Lease) =
        dbQuery(db) {
            if (
                first(
                    "SELECT 1 FROM agent_publish_jobs WHERE $OWNED",
                    job.connection,
                    job.operation,
                    job.attempt,
                ) {
                    true
                } != true
            )
                return@dbQuery false
            val token =
                first("SELECT token_id FROM agent_connections WHERE id=?", job.connection) {
                    it.getObject(1, UUID::class.java)
                } ?: throw projectNotFound()
            val c = workspace.projectConnection(job.user, token)
            val pid = c[dyh.db.AgentConnectionsTable.projectId]
            if (pid != null) requireWriter(pid, job.user)
            else if (c[dyh.db.AgentConnectionsTable.boundAt] != null) throw projectNotFound()
            true
        }

    internal fun finish(job: Lease, result: JsonObject) {
        change(
            "DELETE FROM agent_publish_assets WHERE connection_id=? AND operation_id=? AND attempt=?",
            job.connection,
            job.operation,
            job.attempt,
        )
        if (
            change(
                """UPDATE agent_publish_jobs SET state=?,payload=NULL,result=?::jsonb,lease_until=NULL,
            terminal_at=clock_timestamp(),updated_at=clock_timestamp() WHERE $OWNED""",
                Fields.str(result, "status"),
                result.toString(),
                job.connection,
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
