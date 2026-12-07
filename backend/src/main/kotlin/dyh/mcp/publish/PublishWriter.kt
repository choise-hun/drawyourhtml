package dyh.mcp.publish

import dyh.db.change
import dyh.db.first
import dyh.db.statement
import dyh.api.Conflict
import dyh.api.payloadTooLarge
import dyh.db.AgentConnectionsTable as Connections
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.ProjectsTable
import dyh.workspace.*
import java.util.Base64
import java.util.UUID
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.Database

internal data class ImageAsset(val hash: String, val mime: String, val bytes: ByteArray)

internal class RenderOutput(raw: JsonObject, val documentId: UUID, payload: JsonObject) {
    val document: PreparedDocument
    val selected: List<PreparedFrame>
    val images: List<ImageAsset>
    val warnings = Fields.arr(raw, "warnings").also { it.forEach(Fields::asString) }

    init {
        val body =
            JsonObject(
                raw.filterKeys { it in setOf("kind", "specVersion", "variants", "frames") } +
                    ("documentId" to JsonPrimitive(documentId.toString()))
            )
        if (body.toString().toByteArray().size > 24 * 1024 * 1024)
            throw payloadTooLarge(24L * 1024 * 1024)
        val req = Requests.document(body)
        if ("expectedKind" in payload && Fields.str(payload, "expectedKind") != req.kind) {
            val reason = if (req.kind == "single")
                "표준 시안에는 body의 data-dyh-spec=\"1\", A·B·C 후보와 정적 상태 프레임이 필요합니다. /SKILL.md를 확인하세요."
            else
                "단일 시안에는 표준 시안 표시가 없는 화면 한 장이 필요합니다. /SKILL.md를 확인하세요."
            rule("html", reason)
        }
        for (frame in req.frames) if (frame.content.toString().toByteArray().size > 8 * 1024 * 1024)
            throw payloadTooLarge(8L * 1024 * 1024)
        document = FrameContent.prepareDocument(req)
        val keys =
            payload["frames"]?.jsonArray?.map {
                FrameKey(
                    Fields.str(it.jsonObject, "variantId"),
                    Fields.str(it.jsonObject, "stateId"),
                )
            }
        selected = document.frames.filter { keys == null || it.key in keys }
        val needed =
            selected.flatMap { FrameContent.validateFrame(it.input.content, "content") }.toSet()
        val allImages =
            Fields.arr(raw, "assets").map {
                val item = it.jsonObject
                val bytes = Base64.getDecoder().decode(Fields.str(item, "data"))
                if (bytes.size > AssetService.MAX_ASSET_BYTES)
                    throw payloadTooLarge(AssetService.MAX_ASSET_BYTES)
                val mime = AssetService.detect(Fields.str(item, "mime"), bytes)
                val hash = AssetService.sha256Hex(bytes)
                if (hash != Fields.str(item, "sha256")) rule("assets", "해시가 다릅니다")
                ImageAsset(hash, mime, bytes)
            }
        if (
            allImages.map { it.hash }.toSet() != document.refs ||
                allImages.size != document.refs.size
        )
            rule("assets", "참조 집합이 다릅니다")
        images = allImages.filter { it.hash in needed }
    }
}

internal class PublishWriter(
    private val db: Database,
    private val ws: WorkspaceService,
    private val queue: PublishQueue,
    private val limits: (Plan) -> PlanLimits = PlanLimits::of,
) {
    suspend fun commit(job: Lease, output: RenderOutput) {
        dbQuery(db) {
            lockLease(job)
            for (asset in output.images) change(
                """INSERT INTO agent_publish_assets(connection_id,operation_id,attempt,sha256,mime,bytes)
                VALUES(?,?,?,?,?,?)""",
                job.connection,
                job.operation,
                job.attempt,
                asset.hash,
                asset.mime,
                asset.bytes,
            )
            lockLease(job)
        }
        while (!dbQuery(db) { write(job, output) }) {
            /* 최초 귀속 경합 후 프로젝트 잠금 순서로 다시 진입한다. */
        }
    }

    private fun lockLease(job: Lease) {
        setRemainingTimeout(job)
        if (
            first(
                "SELECT 1 FROM agent_publish_jobs WHERE $OWNED FOR UPDATE",
                job.connection,
                job.operation,
                job.attempt,
            ) {
                true
            } != true
        )
            throw LostLease()
    }

    private fun setRemainingTimeout(job: Lease) {
        val millis =
            first(
                """SELECT floor(extract(epoch FROM (lease_until-clock_timestamp()))*1000)::int
            FROM agent_publish_jobs WHERE $OWNED""",
                job.connection,
                job.operation,
                job.attempt,
            ) {
                it.getInt(1)
            } ?: throw LostLease()
        if (millis <= 0) throw LostLease()
        first(
            "SELECT set_config('statement_timeout',?,true),set_config('lock_timeout',?,true)",
            millis.toString(),
            millis.toString(),
        ) {
            true
        }
    }

    private fun write(job: Lease, out: RenderOutput): Boolean {
        setRemainingTimeout(job)
        val token =
            first(
                "SELECT token_id FROM agent_connections WHERE id=? AND user_id=?",
                job.connection,
                job.user,
            ) {
                it.getObject(1, UUID::class.java)
            } ?: throw projectNotFound()
        val initial = ws.projectConnection(job.user, token)
        val oldProject = initial[Connections.projectId]
        val project = oldProject?.let(::lockProject)
        if (oldProject == null)
            first("SELECT id FROM users WHERE id=? FOR NO KEY UPDATE", job.user) { true }
        if (oldProject != null)
            first(
                """SELECT role FROM project_members WHERE project_id=? AND user_id=? FOR SHARE""",
                oldProject,
                job.user,
            ) {
                true
            }
        setRemainingTimeout(job)
        val c = ws.projectConnection(job.user, token, lock = true)
        if (c[Connections.projectId] != oldProject) return false
        lockLease(job)
        val creating = Fields.str(job.payload, "intent") == "create"
        val pid =
            if (oldProject != null) {
                requireWriter(oldProject, job.user)
                oldProject
            } else {
                if (!creating || c[Connections.boundAt] != null || c[Connections.mode] != "new")
                    throw projectNotFound()
                val id = UUID.randomUUID()
                ws.createProjectLocked(
                    job.user,
                    ProjectCreateRequest(id, checkNotNull(c[Connections.proposedName])),
                )
                change(
                    "UPDATE agent_connections SET project_id=?,bound_at=clock_timestamp() WHERE id=?",
                    id,
                    job.connection,
                )
                id
            }
        val missing = missingAssets(pid, out.images.map { it.hash }).toSet()
        quotaCheck(
            pid,
            out.images.filter { it.hash in missing }.sumOf { it.bytes.size.toLong() },
            limits,
        )
        change(
            """INSERT INTO project_assets(project_id,sha256,mime,size_bytes,bytes,created_by,created_at)
            SELECT ?,sha256,mime,octet_length(bytes),bytes,?,clock_timestamp() FROM agent_publish_assets
            WHERE connection_id=? AND operation_id=? AND attempt=? ON CONFLICT DO NOTHING""",
            pid,
            job.user,
            job.connection,
            job.operation,
            job.attempt,
        )
        val revision =
            if (creating) {
                ws.insertFile(
                    pid,
                    job.user,
                    out.document,
                    Fields.str(job.payload, "fileKey"),
                    Fields.str(job.payload, "title"),
                    project?.get(ProjectsTable.documentId) == null,
                    SOURCE_AI,
                )
                1L
            } else revise(pid, job, out)
        val link = "${queue.appOrigin()}/?projectId=$pid&documentId=${out.documentId}"
        queue.finish(
            job,
            response(job.operation, "succeeded", pid, out.documentId, revision, link, out.warnings),
        )
        return true
    }

    private fun revise(pid: UUID, job: Lease, out: RenderOutput): Long {
        val did = out.documentId
        val current = ws.readFile(pid, did)
        val base = Fields.long(job.payload, "baseDocumentRevision")
        if (current.file.documentRevision != base)
            throw Conflict(
                "DOCUMENT_REVISION_CONFLICT",
                "파일이 먼저 변경되었습니다.",
                buildJsonObject {
                    put("documentId", did.toString())
                    put("currentDocumentRevision", current.file.documentRevision)
                },
            )
        if (current.file.kind != out.document.req.kind)
            throw Conflict(
                "DOCUMENT_KIND_MISMATCH",
                "파일 종류가 다릅니다.",
                buildJsonObject {
                    put("documentId", did.toString())
                    put("currentKind", current.file.kind)
                    put("requestedKind", out.document.req.kind)
                },
            )
        if (out.selected.size != Fields.arr(job.payload, "frames").size)
            rule("frames", "HTML에 지정한 상태가 없습니다")
        val variants = mergedVariants(current, out.selected.map { it.input })
        val order = variants.flatMap { v -> v.stateIds.map { FrameKey(v.id, it) } }
        // 교체한 직전 본문은 이력으로 이동한다. 같은 쓰기에서 밀려나는 이력 바이트는 새 사용량에서 뺀다.
        val delta =
            out.selected.sumOf { f ->
                val evicted =
                    first(
                        """SELECT COALESCE(sum(content_bytes),0) FROM (
                SELECT content_bytes FROM frame_history WHERE project_id=? AND document_id=? AND variant_id=? AND state_id=?
                ORDER BY revision DESC OFFSET ?) AS old""",
                        pid,
                        did,
                        f.key.variantId,
                        f.key.stateId,
                        WorkspaceService.HISTORY_KEEP - 1,
                    ) {
                        it.getLong(1)
                    }
                f.contentGz.size - (evicted ?: 0L)
            }
        quotaCheck(pid, delta, limits)
        for (f in out.selected) {
            val key = f.key
            change(
                """INSERT INTO frame_history(project_id,document_id,variant_id,state_id,revision,content,content_bytes,source,author_id,created_at,frame_meta)
                SELECT project_id,document_id,variant_id,state_id,revision,content,content_bytes,source,updated_by,clock_timestamp(),
                  jsonb_build_object('label',label,'kind',kind,'baseStateId',base_state_id,'actions',actions::jsonb)
                FROM frames WHERE project_id=? AND document_id=? AND variant_id=? AND state_id=?""",
                pid,
                did,
                key.variantId,
                key.stateId,
            )
            change(
                """INSERT INTO frames(project_id,document_id,variant_id,state_id,position,label,kind,base_state_id,actions,
                content,content_bytes,revision,updated_at,updated_by,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,clock_timestamp(),?,'ai')
                ON CONFLICT (project_id,document_id,variant_id,state_id) DO UPDATE SET label=excluded.label,kind=excluded.kind,
                base_state_id=excluded.base_state_id,actions=excluded.actions,content=excluded.content,content_bytes=excluded.content_bytes,
                last_save_id=NULL,revision=frames.revision+1,updated_at=excluded.updated_at,updated_by=excluded.updated_by,source='ai'""",
                pid,
                did,
                key.variantId,
                key.stateId,
                order.indexOf(key).coerceAtLeast(0),
                f.input.label,
                f.input.kind,
                f.input.baseStateId,
                f.actionsJson,
                f.contentGz,
                f.contentGz.size,
                job.user,
            )
            change(
                """DELETE FROM frame_history WHERE project_id=? AND document_id=? AND variant_id=? AND state_id=?
                AND revision IN (SELECT revision FROM frame_history WHERE project_id=? AND document_id=? AND variant_id=? AND state_id=?
                ORDER BY revision DESC OFFSET ?)""",
                pid,
                did,
                key.variantId,
                key.stateId,
                pid,
                did,
                key.variantId,
                key.stateId,
                WorkspaceService.HISTORY_KEEP,
            )
        }
        order.forEachIndexed { pos, key ->
            change(
                "UPDATE frames SET position=? WHERE project_id=? AND document_id=? AND variant_id=? AND state_id=? AND position<>?",
                pos,
                pid,
                did,
                key.variantId,
                key.stateId,
                pos,
            )
        }
        val meta = Json.encodeToString(variants)
        change(
            """UPDATE documents SET variants_json=?,revision=revision+1,updated_at=clock_timestamp(),updated_by=?,source='ai'
            WHERE project_id=? AND id=?""",
            meta,
            job.user,
            pid,
            did,
        )
        change(
            """UPDATE projects SET updated_at=clock_timestamp(),document_variants=CASE WHEN document_id=? THEN ? ELSE document_variants END
            WHERE id=?""",
            did,
            meta,
            pid,
        )
        return base + 1
    }
}
