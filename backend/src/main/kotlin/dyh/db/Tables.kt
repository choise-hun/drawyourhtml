package dyh.db

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.CurrentTimestampWithTimeZone
import org.jetbrains.exposed.sql.javatime.timestampWithTimeZone

/** `dyh.users` (V1). id = Supabase JWT `sub`. 서버가 id를 만들지 않는다 */
object UsersTable : Table("users") {
    val id = uuid("id")
    val email = text("email").default("")
    val displayName = text("display_name").default("")
    /** 요금제(V3, W21). 운영자가 DB에서만 바꾼다 */
    val plan = text("plan").default("free")
    val createdAt = timestampWithTimeZone("created_at").defaultExpression(CurrentTimestampWithTimeZone)

    override val primaryKey = PrimaryKey(id)
}

/** `dyh.personal_access_tokens` (V2). 원문은 저장하지 않고 SHA-256(`token_hash`)만 둔다(C10) */
object PersonalAccessTokensTable : Table("personal_access_tokens") {
    val id = uuid("id")
    val userId = uuid("user_id")
    val name = text("name").default("")
    val tokenHash = binary("token_hash")
    val tokenHint = text("token_hint")
    val scope = text("scope").default("mcp")
    val createdAt = timestampWithTimeZone("created_at").defaultExpression(CurrentTimestampWithTimeZone)
    val expiresAt = timestampWithTimeZone("expires_at").nullable()
    val lastUsedAt = timestampWithTimeZone("last_used_at").nullable()
    val revokedAt = timestampWithTimeZone("revoked_at").nullable()

    override val primaryKey = PrimaryKey(id)
}

// ── F5-2 작업공간(V3, 명세 §4.1). 시각은 서비스가 주입된 시계로 넣는다 ──

object ProjectsTable : Table("projects") {
    val id = uuid("id")
    val name = text("name")
    val documentId = uuid("document_id").nullable()
    val documentKind = text("document_kind").nullable()
    val specVersion = integer("spec_version").nullable()
    val documentVariants = text("document_variants").default("[]")
    val documentUpdatedAt = timestampWithTimeZone("document_updated_at").nullable()
    val documentUpdatedBy = uuid("document_updated_by").nullable()
    val documentSource = text("document_source").nullable()
    val createdAt = timestampWithTimeZone("created_at")
    val updatedAt = timestampWithTimeZone("updated_at")

    override val primaryKey = PrimaryKey(id)
}

object ProjectMembersTable : Table("project_members") {
    val projectId = uuid("project_id")
    val userId = uuid("user_id")
    val role = text("role")
    val createdAt = timestampWithTimeZone("created_at")

    override val primaryKey = PrimaryKey(projectId, userId)
}

object FramesTable : Table("frames") {
    val projectId = uuid("project_id")
    val documentId = uuid("document_id")
    val variantId = text("variant_id")
    val stateId = text("state_id")
    val position = integer("position")
    val label = text("label")
    val kind = text("kind")
    val baseStateId = text("base_state_id").nullable()
    val actions = text("actions")
    val content = binary("content")
    val contentBytes = integer("content_bytes")
    val lastSaveId = uuid("last_save_id").nullable()
    val revision = long("revision")
    val updatedAt = timestampWithTimeZone("updated_at")
    val updatedBy = uuid("updated_by").nullable()
    val writeSource = text("source")

    override val primaryKey = PrimaryKey(projectId, documentId, variantId, stateId)
}

/** 덮어쓰이기 직전 본문 스냅샷(W12) */
object FrameHistoryTable : Table("frame_history") {
    val projectId = uuid("project_id")
    val documentId = uuid("document_id")
    val variantId = text("variant_id")
    val stateId = text("state_id")
    val revision = long("revision")
    val content = binary("content")
    val contentBytes = integer("content_bytes")
    val writeSource = text("source")
    val frameMeta = text("frame_meta").nullable()
    val authorId = uuid("author_id").nullable()
    val createdAt = timestampWithTimeZone("created_at")

    override val primaryKey = PrimaryKey(projectId, documentId, variantId, stateId, revision)
}

object ProjectAssetsTable : Table("project_assets") {
    val projectId = uuid("project_id")
    val sha256 = text("sha256")
    val mime = text("mime")
    val sizeBytes = integer("size_bytes")
    val bytes = binary("bytes")
    val createdBy = uuid("created_by").nullable()
    val createdAt = timestampWithTimeZone("created_at")

    override val primaryKey = PrimaryKey(projectId, sha256)
}

object ProjectPartsTable : Table("project_parts") {
    val id = uuid("id")
    val projectId = uuid("project_id")
    val name = text("name")
    val sourceKind = text("source_kind")
    val thumbnailSha256 = text("thumbnail_sha256")
    val width = integer("width")
    val height = integer("height")
    val nodes = binary("nodes")
    val nodesBytes = integer("nodes_bytes")
    val createdBy = uuid("created_by").nullable()
    val createdAt = timestampWithTimeZone("created_at")

    override val primaryKey = PrimaryKey(id)
}

/** `dyh.setup_tickets` (V4, F6-3 §3.2). 티켓 원문은 저장하지 않는다 */
object SetupTicketsTable : Table("setup_tickets") {
    val ticketHash = binary("ticket_hash")
    val userId = uuid("user_id")
    val createdAt = timestampWithTimeZone("created_at")
    val expiresAt = timestampWithTimeZone("expires_at")
    val usedAt = timestampWithTimeZone("used_at").nullable()
    val connectionId = uuid("connection_id").nullable()
    val projectId = uuid("project_id").nullable()

    val projectMode = text("project_mode").nullable()
    val proposedName = text("proposed_project_name").nullable()

    override val primaryKey = PrimaryKey(ticketHash)
}

object AgentConnectionsTable : Table("agent_connections") {
    val id = uuid("id")
    val userId = uuid("user_id")
    val tokenId = uuid("token_id")
    val mode = text("mode")
    val projectId = uuid("project_id").nullable()
    val createdAt = timestampWithTimeZone("created_at")
    val proposedName = text("proposed_project_name").nullable()
    val boundAt = timestampWithTimeZone("bound_at").nullable()
    val revokedAt = timestampWithTimeZone("revoked_at").nullable()
    val connectedAt = timestampWithTimeZone("connected_at").nullable()

    override val primaryKey = PrimaryKey(id)
}

object DocumentsTable : Table("documents") {
    val projectId = uuid("project_id")
    val id = uuid("id")
    val fileKey = text("file_key")
    val title = text("title")
    val kind = text("kind")
    val specVersion = integer("spec_version").nullable()
    val variants = text("variants_json")
    val revision = long("revision")
    val createdAt = timestampWithTimeZone("created_at")
    val updatedAt = timestampWithTimeZone("updated_at")
    val updatedBy = uuid("updated_by").nullable()
    val writeSource = text("source")

    override val primaryKey = PrimaryKey(projectId, id)
}

object DocumentOperationsTable : Table("document_operations") {
    val userId = uuid("user_id")
    val projectId = uuid("project_id")
    val operationId = uuid("operation_id")
    val requestHash = binary("request_hash")
    val result = text("result_json") // PostgreSQL jsonb, read as text for the response DTO

    override val primaryKey = PrimaryKey(userId, projectId, operationId)
}
