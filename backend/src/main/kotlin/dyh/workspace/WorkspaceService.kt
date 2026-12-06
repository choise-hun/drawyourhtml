package dyh.workspace

import dyh.api.Conflict
import dyh.api.Forbidden
import dyh.api.InvalidInputException
import dyh.api.NotFoundException
import dyh.api.PayloadTooLarge
import dyh.api.ServiceUnavailableException
import dyh.api.UnauthorizedException
import dyh.auth.PatTokens
import dyh.db.AgentConnectionsTable as Connections
import dyh.db.PersonalAccessTokensTable as Tokens
import dyh.user.UserService
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.DocumentsTable as Files
import dyh.db.DocumentOperationsTable as Operations
import dyh.db.FrameHistoryTable
import dyh.db.FramesTable
import dyh.db.ProjectAssetsTable
import dyh.db.ProjectMembersTable
import dyh.db.ProjectsTable
import dyh.db.UsersTable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.plus
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.SqlExpressionBuilder.greater
import org.jetbrains.exposed.sql.SqlExpressionBuilder.isNull
import org.jetbrains.exposed.sql.statements.StatementType
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.jetbrains.exposed.sql.vendors.ForUpdateOption
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID

// ── 서비스 공통(같은 dbQuery 안에서만 부른다) ──

const val PROJECT_NOT_FOUND = "프로젝트를 찾을 수 없습니다."
const val FRAME_NOT_FOUND = "프레임을 찾을 수 없습니다."
const val HISTORY_NOT_FOUND = "이력을 찾을 수 없습니다."

/** 비멤버·미존재·형식 틀린 id 모두 같은 404(불변식 7) */
fun projectNotFound() = NotFoundException(PROJECT_NOT_FOUND)

internal fun ts(i: Instant): OffsetDateTime = OffsetDateTime.ofInstant(i, ZoneOffset.UTC)

internal fun iso(t: OffsetDateTime): String = t.toInstant().toString()

/** DB(timestamptz)가 마이크로초까지 담으므로 같은 값을 응답·재생 응답에 주도록 자른다 */
internal fun Clock.nowMicros(): Instant = instant().truncatedTo(ChronoUnit.MICROS)

internal fun roleOf(projectId: UUID, userId: UUID): Role? =
    ProjectMembersTable.select(ProjectMembersTable.role)
        .where { (ProjectMembersTable.projectId eq projectId) and (ProjectMembersTable.userId eq userId) }
        .singleOrNull()
        ?.let { Role.fromDb(it[ProjectMembersTable.role]) }

internal fun requireMember(projectId: UUID, userId: UUID): Role = roleOf(projectId, userId) ?: throw projectNotFound()

internal fun requireWriter(projectId: UUID, userId: UUID): Role {
    val role = requireMember(projectId, userId)
    if (role == Role.VIEWER) throw Forbidden("READ_ONLY", "보기 권한만 있어 바꿀 수 없습니다.")
    return role
}

/**
 * 잠금 순서(§6): 프레임·프로젝트 행을 바꾸는 쓰기는 프로젝트 행을 먼저 `FOR NO KEY UPDATE`로 잡는다.
 * 멤버·자산·이력의 FK 삽입(KEY SHARE)은 막지 않는다. 프로젝트가 동시에 지워졌으면 404
 */
internal fun lockProject(projectId: UUID): ResultRow =
    ProjectsTable.selectAll().where { ProjectsTable.id eq projectId }
        .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate())
        .singleOrNull() ?: throw projectNotFound()

internal fun userRefs(ids: Collection<UUID>): Map<UUID, UserRef> {
    if (ids.isEmpty()) return emptyMap()
    return UsersTable.select(UsersTable.id, UsersTable.displayName)
        .where { UsersTable.id inList ids.toSet() }
        .associate { it[UsersTable.id] to UserRef(it[UsersTable.id].toString(), it[UsersTable.displayName]) }
}

/** 프로젝트에 없는 자산 hex(요청 순서 유지). 바인드 변수 수를 넘지 않게 나눠 묻는다 */
internal fun missingAssets(projectId: UUID, hashes: Collection<String>): List<String> {
    if (hashes.isEmpty()) return emptyList()
    val present = HashSet<String>()
    for (chunk in hashes.toSet().chunked(1000)) {
        ProjectAssetsTable.select(ProjectAssetsTable.sha256)
            .where { (ProjectAssetsTable.projectId eq projectId) and (ProjectAssetsTable.sha256 inList chunk) }
            .forEach { present += it[ProjectAssetsTable.sha256] }
    }
    return hashes.filter { it !in present }.distinct()
}

internal fun requireAssets(projectId: UUID, hashes: Collection<String>) {
    val missing = missingAssets(projectId, hashes)
    if (missing.isNotEmpty()) {
        throw InvalidInputException(
            "올라가지 않은 이미지가 있습니다.",
            code = "ASSET_MISSING",
            detail = buildJsonObject { putJsonArray("missing") { missing.forEach { add(JsonPrimitive(it)) } } }
        )
    }
}

/** W18 사용량: 소유자가 owner인 모든 프로젝트의 자산·현재 본문·이력·파츠 크기 열 합(큰 값은 해제하지 않는다) */
internal fun ownerUsage(ownerId: UUID): Long {
    val sql = """
        WITH owned AS (SELECT project_id FROM project_members WHERE user_id = ? AND role = 'owner')
        SELECT
          (SELECT COALESCE(SUM(size_bytes), 0) FROM project_assets WHERE project_id IN (SELECT project_id FROM owned))
        + (SELECT COALESCE(SUM(content_bytes), 0) FROM frames WHERE project_id IN (SELECT project_id FROM owned))
        + (SELECT COALESCE(SUM(content_bytes), 0) FROM frame_history WHERE project_id IN (SELECT project_id FROM owned))
        + (SELECT COALESCE(SUM(nodes_bytes), 0) FROM project_parts WHERE project_id IN (SELECT project_id FROM owned))
    """.trimIndent()
    return TransactionManager.current().exec(sql, listOf(UUIDColumnType() to ownerId), StatementType.SELECT) { rs ->
        rs.next()
        rs.getLong(1)
    } ?: 0L
}

/**
 * 저장량을 늘리는 쓰기의 소유자 상한(W18·W21). 줄이는 쓰기는 늘 통과. editor가 써도 **소유자** plan 기준.
 * 동시 쓰기로 잠깐 넘을 수 있는 느슨한 상한
 */
internal fun quotaCheck(projectId: UUID, delta: Long, limitsOf: (Plan) -> PlanLimits) {
    if (delta <= 0) return
    val owner = ProjectMembersTable.join(UsersTable, JoinType.INNER, ProjectMembersTable.userId, UsersTable.id)
        .select(UsersTable.id, UsersTable.plan)
        .where { (ProjectMembersTable.projectId eq projectId) and (ProjectMembersTable.role eq Role.OWNER.db) }
        .singleOrNull() ?: return
    val limit = limitsOf(Plan.fromDb(owner[UsersTable.plan])).maxOwnerAssetBytes ?: return
    val used = ownerUsage(owner[UsersTable.id])
    if (used + delta > limit) {
        throw PayloadTooLarge(
            code = "QUOTA_EXCEEDED",
            message = "저장 공간 한도를 넘었습니다.",
            detail = buildJsonObject {
                put("limitBytes", limit)
                put("usedBytes", used)
            }
        )
    }
}

internal fun userJson(ref: UserRef?): JsonObject? = ref?.let {
    buildJsonObject {
        put("id", it.id)
        put("displayName", it.displayName)
    }
}

/**
 * 프로젝트·멤버십·문서·프레임·이력(§6). 본문 파싱·검증·재직렬화·gzip은 호출 전(트랜잭션 밖)에 끝나 있다.
 */
class WorkspaceService(
    private val db: Database?,
    private val clock: Clock = Clock.systemUTC(),
    private val limitsOf: (Plan) -> PlanLimits = PlanLimits::of
) {
    companion object {
        const val HISTORY_KEEP = 20
        val SNAPSHOT_INTERVAL: Duration = Duration.ofMinutes(10)
    }

    private fun database(): Database = db ?: throw ServiceUnavailableException()

    private fun projectDto(row: ResultRow, role: Role) = ProjectDto(
        id = row[ProjectsTable.id].toString(),
        name = row[ProjectsTable.name],
        role = role.db,
        createdAt = iso(row[ProjectsTable.createdAt]),
        updatedAt = iso(row[ProjectsTable.updatedAt]),
        documentId = row[ProjectsTable.documentId]?.toString()
    )

    private fun projectRow(projectId: UUID, lock: ForUpdateOption? = null): ResultRow {
        val query = ProjectsTable.selectAll().where { ProjectsTable.id eq projectId }
        return (lock?.let { query.forUpdate(it) } ?: query).singleOrNull() ?: throw projectNotFound()
    }

    private fun projectReplay(userId: UUID, projectId: UUID): ProjectDto? {
        val existing = ProjectsTable.selectAll().where { ProjectsTable.id eq projectId }.singleOrNull() ?: return null
        val role = roleOf(projectId, userId) ?: throw Conflict("ID_CONFLICT", "이미 쓰인 프로젝트 id입니다.")
        return projectDto(existing, role)
    }

    suspend fun listProjects(userId: UUID): List<ProjectDto> = dbQuery(database()) {
        ProjectsTable.join(ProjectMembersTable, JoinType.INNER, ProjectsTable.id, ProjectMembersTable.projectId)
            .selectAll()
            .where { ProjectMembersTable.userId eq userId }
            .orderBy(ProjectsTable.createdAt to SortOrder.ASC, ProjectsTable.id to SortOrder.ASC)
            .map { projectDto(it, Role.fromDb(it[ProjectMembersTable.role])) }
    }

    /** `true` = 새로 만듦(201), `false` = 같은 id에 이미 멤버(200 재생, 이름 안 바꿈). 재생은 개수 상한보다 먼저 */
    suspend fun createProject(userId: UUID, req: ProjectCreateRequest): Pair<ProjectDto, Boolean> = dbQuery(database()) {
        createProjectLocked(userId, req)
    }

    internal fun createProjectLocked(userId: UUID, req: ProjectCreateRequest): Pair<ProjectDto, Boolean> {
        val now = ts(clock.nowMicros())
        projectReplay(userId, req.id)?.let { return it to false }

        // 같은 사용자의 동시 생성이 개수 상한을 함께 넘지 않게 사용자 행으로 직렬화한다
        val plan = UsersTable.select(UsersTable.plan).where { UsersTable.id eq userId }
            .forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate())
            .single()[UsersTable.plan]
        val max = limitsOf(Plan.fromDb(plan)).maxOwnedProjects
        repeat(2) {
            // 잠금을 기다리는 동안 먼저 커밋된 생성은 상한 검사 전에 재생한다
            projectReplay(userId, req.id)?.let { return it to false }
            if (max != null) {
                val owned = ProjectMembersTable.selectAll()
                    .where { (ProjectMembersTable.userId eq userId) and (ProjectMembersTable.role eq Role.OWNER.db) }
                    .count()
                if (owned >= max) {
                    throw Conflict("PROJECT_LIMIT", "프로젝트는 ${max}개까지 만들 수 있습니다.", buildJsonObject { put("limit", max) })
                }
            }
            val inserted = ProjectsTable.insertIgnore {
                it[id] = req.id
                it[name] = req.name
                it[createdAt] = now
                it[updatedAt] = now
            }.insertedCount
            if (inserted == 1) {
                ProjectMembersTable.insert {
                    it[projectId] = req.id
                    it[ProjectMembersTable.userId] = userId
                    it[role] = Role.OWNER.db
                    it[createdAt] = now
                }
                return projectDto(projectRow(req.id), Role.OWNER) to true
            }
            // 동시 생성에 졌다: 처음 조회부터 한 번 더
        }
        error("프로젝트 생성 재시도 실패")
    }

    suspend fun getProject(userId: UUID, projectId: UUID): ProjectDto = dbQuery(database()) {
        val role = requireMember(projectId, userId)
        projectDto(projectRow(projectId), role)
    }

    /** 마지막 쓰기 우선(W20) */
    suspend fun renameProject(userId: UUID, projectId: UUID, name: String): ProjectDto = dbQuery(database()) {
        lockProject(projectId)
        val role = requireWriter(projectId, userId)
        val now = ts(clock.nowMicros())
        ProjectsTable.update({ ProjectsTable.id eq projectId }) {
            it[ProjectsTable.name] = name
            it[updatedAt] = now
        }
        projectDto(projectRow(projectId), role)
    }

    /** owner만. 프레임·이력·자산·파츠·멤버는 FK 연쇄로 함께 지운다 */
    suspend fun deleteProject(userId: UUID, projectId: UUID) = dbQuery(database()) {
        lockProject(projectId)
        val role = requireMember(projectId, userId)
        if (role != Role.OWNER) throw Forbidden("OWNER_ONLY", "소유자만 삭제할 수 있습니다.")
        ProjectsTable.deleteWhere { id eq projectId }
        Unit
    }

    // ── 문서 ──

    private class FrameRaw(
        val variantId: String,
        val stateId: String,
        val label: String,
        val kind: String,
        val baseStateId: String?,
        val actionsJson: String,
        val revision: Long,
        val updatedAt: String,
        val updatedBy: UserRef?,
        val source: String
    )

    private class DocumentRaw(
        val documentId: UUID?,
        val kind: String?,
        val specVersion: Int?,
        val variantsJson: String,
        val updatedAt: String?,
        val frames: List<FrameRaw>
    )

    private fun readDocument(projectId: UUID, p: ResultRow = projectRow(projectId)): DocumentRaw {
        val documentId = p[ProjectsTable.documentId] ?: return DocumentRaw(null, null, null, "[]", null, emptyList())
        return DocumentRaw(
            documentId = documentId,
            kind = p[ProjectsTable.documentKind],
            specVersion = p[ProjectsTable.specVersion],
            variantsJson = p[ProjectsTable.documentVariants],
            updatedAt = p[ProjectsTable.documentUpdatedAt]?.let(::iso),
            frames = readFrames(projectId, documentId)
        )
    }

    private fun readFrames(projectId: UUID, documentId: UUID): List<FrameRaw> {
        val rows = FramesTable.select(
            FramesTable.variantId, FramesTable.stateId, FramesTable.label, FramesTable.kind, FramesTable.baseStateId,
            FramesTable.actions, FramesTable.revision, FramesTable.updatedAt, FramesTable.updatedBy, FramesTable.writeSource
        )
            .where { (FramesTable.projectId eq projectId) and (FramesTable.documentId eq documentId) }
            .orderBy(FramesTable.position to SortOrder.ASC)
            .toList()
        val users = userRefs(rows.mapNotNull { it[FramesTable.updatedBy] })
        return rows.map {
            FrameRaw(
                variantId = it[FramesTable.variantId],
                stateId = it[FramesTable.stateId],
                label = it[FramesTable.label],
                kind = it[FramesTable.kind],
                baseStateId = it[FramesTable.baseStateId],
                actionsJson = it[FramesTable.actions],
                revision = it[FramesTable.revision],
                updatedAt = iso(it[FramesTable.updatedAt]),
                updatedBy = it[FramesTable.updatedBy]?.let { id -> users[id] },
                source = it[FramesTable.writeSource]
            )
        }
    }

    /** 저장된 JSON 문자열 해석은 트랜잭션 밖에서 */
    private fun DocumentRaw.toDto() = DocumentDto(
        documentId = documentId?.toString(),
        kind = kind,
        specVersion = specVersion,
        variants = FrameContent.decodeVariants(variantsJson),
        updatedAt = updatedAt,
        frames = frames.map {
            FrameSummary(
                variantId = it.variantId,
                stateId = it.stateId,
                label = it.label,
                kind = it.kind,
                baseStateId = it.baseStateId,
                actions = FrameContent.decodeActions(it.actionsJson),
                revision = it.revision,
                updatedAt = it.updatedAt,
                updatedBy = it.updatedBy,
                source = it.source
            )
        }
    )

    suspend fun getDocument(userId: UUID, projectId: UUID): DocumentDto = dbQuery(database()) {
        requireMember(projectId, userId)
        // 프레임 조회까지 교체를 막되 같은 문서의 다른 조회는 허용한다
        val project = projectRow(projectId, ForUpdateOption.PostgreSQL.ForShare())
        readDocument(projectId, project)
    }.toDto()

    /**
     * 문서 교체(W10): 프로젝트 행 잠금 → 같은 documentId면 재생 → expected 불일치면 409 → 자산·상한 확인 →
     * 기존 파일을 보존하고 새 프레임 revision 1 삽입. 문서 생성은 이력을 만들지 않는다(W12)
     */
    suspend fun replaceDocument(userId: UUID, projectId: UUID, doc: PreparedDocument): DocumentDto = dbQuery(database()) {
        val p = lockProject(projectId)
        requireWriter(projectId, userId)
        val req = doc.req
        val current = p[ProjectsTable.documentId]
        if (current == req.documentId) return@dbQuery readDocument(projectId)
        if (current != req.expectedDocumentId) {
            val by = p[ProjectsTable.documentUpdatedBy]?.let { userRefs(listOf(it))[it] }
            throw Conflict(
                "DOCUMENT_CONFLICT",
                "다른 사람이 문서를 먼저 바꿨습니다.",
                buildJsonObject {
                    put("currentDocumentId", current?.toString())
                    put("updatedAt", p[ProjectsTable.documentUpdatedAt]?.let(::iso))
                    put("updatedBy", userJson(by) ?: JsonNull)
                    put("source", p[ProjectsTable.documentSource])
                }
            )
        }
        // A v2 client may already have chosen the suggested key for another file.
        var key = "legacy-${req.documentId}"
        while (fileIdForKey(projectId, key) != null) key = "legacy-${UUID.randomUUID()}"
        insertFile(projectId, userId, doc, key, p[ProjectsTable.name], movePointer = true)
        readDocument(projectId)
    }.toDto()

    private fun fileWhere(projectId: UUID, id: UUID) =
        (Files.projectId eq projectId) and (Files.id eq id)

    private fun fileRow(projectId: UUID, id: UUID): ResultRow =
        Files.selectAll().where { fileWhere(projectId, id) }.singleOrNull() ?: throw projectNotFound()

    private fun fileIdForKey(projectId: UUID, key: String): UUID? =
        Files.select(Files.id).where { (Files.projectId eq projectId) and (Files.fileKey eq key) }.singleOrNull()?.get(Files.id)

    internal fun insertFile(projectId: UUID, userId: UUID, doc: PreparedDocument, key: String, title: String, movePointer: Boolean, source: String = SOURCE_USER) {
        val req = doc.req
        val duplicate = fileIdForKey(projectId, key)
        if (duplicate != null) throw Conflict("FILE_KEY_EXISTS", "이미 사용 중인 파일 키입니다.", buildJsonObject {
            put("documentId", duplicate.toString())
            put("fileKey", key)
        })
        if (!Files.select(Files.id).where { fileWhere(projectId, req.documentId) }.empty()) {
            throw Conflict("ID_CONFLICT", "이미 쓰인 문서 id입니다.")
        }
        requireAssets(projectId, doc.refs)
        quotaCheck(projectId, doc.frames.sumOf { it.contentGz.size.toLong() }, limitsOf)
        val now = ts(clock.nowMicros())
        Files.insert {
            it[Files.projectId] = projectId
            it[id] = req.documentId
            it[fileKey] = key
            it[Files.title] = title
            it[kind] = req.kind
            it[specVersion] = req.specVersion
            it[variants] = doc.variantsJson
            it[revision] = 1
            it[createdAt] = now
            it[updatedAt] = now
            it[updatedBy] = userId
            it[writeSource] = source
        }
        ProjectsTable.update({ ProjectsTable.id eq projectId }) {
            if (movePointer) {
                it[documentId] = req.documentId
                it[documentKind] = req.kind
                it[specVersion] = req.specVersion
                it[documentVariants] = doc.variantsJson
                it[documentUpdatedAt] = now
                it[documentUpdatedBy] = userId
                it[documentSource] = source
            }
            it[updatedAt] = now
        }
        FramesTable.batchInsert(doc.frames, shouldReturnGeneratedValues = false) { f ->
            this[FramesTable.projectId] = projectId
            this[FramesTable.documentId] = req.documentId
            this[FramesTable.variantId] = f.key.variantId
            this[FramesTable.stateId] = f.key.stateId
            this[FramesTable.position] = f.position
            this[FramesTable.label] = f.input.label
            this[FramesTable.kind] = f.input.kind
            this[FramesTable.baseStateId] = f.input.baseStateId
            this[FramesTable.actions] = f.actionsJson
            this[FramesTable.content] = f.contentGz
            this[FramesTable.contentBytes] = f.contentGz.size
            this[FramesTable.lastSaveId] = null
            this[FramesTable.revision] = 1L
            this[FramesTable.updatedAt] = now
            this[FramesTable.updatedBy] = userId
            this[FramesTable.writeSource] = source
        }
    }

    private fun summary(row: ResultRow) = FileSummaryDto(
        row[Files.projectId].toString(), row[Files.id].toString(), row[Files.fileKey], row[Files.title],
        row[Files.kind], row[Files.revision], iso(row[Files.createdAt]), iso(row[Files.updatedAt]), row[Files.writeSource]
    )

    internal fun readFile(projectId: UUID, id: UUID): DesignFileDto {
        val row = fileRow(projectId, id)
        val doc = DocumentRaw(id, row[Files.kind], row[Files.specVersion], row[Files.variants],
            iso(row[Files.updatedAt]), readFrames(projectId, id)).toDto()
        return DesignFileDto(summary(row), doc.specVersion, doc.variants, doc.frames)
    }

    suspend fun getDesignFile(userId: UUID, projectId: UUID, documentId: UUID): DesignFileDto = dbQuery(database()) {
        projectRow(projectId, ForUpdateOption.PostgreSQL.ForShare())
        requireMember(projectId, userId)
        readFile(projectId, documentId)
    }

    suspend fun getDesignFileByKey(userId: UUID, projectId: UUID, fileKey: String): DesignFileDto = dbQuery(database()) {
        projectRow(projectId, ForUpdateOption.PostgreSQL.ForShare())
        requireMember(projectId, userId)
        readFile(projectId, fileIdForKey(projectId, fileKey) ?: throw projectNotFound())
    }

    internal fun projectConnection(userId: UUID, tokenId: UUID, lock: Boolean = false): ResultRow {
        val query = Connections.selectAll().where {
            (Connections.userId eq userId) and (Connections.tokenId eq tokenId)
        }
        val connection = (if (lock) query.forUpdate(ForUpdateOption.PostgreSQL.ForNoKeyUpdate()) else query)
            .singleOrNull()
        val now = ts(clock.nowMicros())
        if (connection == null || connection[Connections.revokedAt] != null ||
            Tokens.select(Tokens.id).where {
                (Tokens.userId eq userId) and (Tokens.id eq tokenId) and
                    (Tokens.scope eq PatTokens.PROJECT_SCOPE) and Tokens.revokedAt.isNull() and
                    (Tokens.expiresAt.isNull() or (Tokens.expiresAt greater now))
            }.empty()
        ) throw UnauthorizedException(UserService.INVALID_PAT_MESSAGE)
        return connection
    }

    suspend fun projectConnectionContext(userId: UUID, tokenId: UUID, confirm: Boolean = false): ProjectConnectionContext =
        dbQuery(database()) {
            val initial = projectConnection(userId, tokenId)
            val projectId = initial[Connections.projectId]
            val project = projectId?.let { id ->
                val query = ProjectsTable.selectAll().where { ProjectsTable.id eq id }
                (if (confirm) query.forUpdate(ForUpdateOption.PostgreSQL.ForShare()) else query).singleOrNull()
            }
            val connection = if (confirm) projectConnection(userId, tokenId, lock = true) else initial
            // 첫 커밋이 연결 잠금을 먼저 얻었으면 귀속된 대상을 다시 읽는다.
            val currentId = connection[Connections.projectId]
            val current = if (currentId == projectId) project else currentId?.let { id ->
                ProjectsTable.selectAll().where { ProjectsTable.id eq id }.singleOrNull()
            }
            val role = current?.let { roleOf(it[ProjectsTable.id], userId) }
            val id = connection[Connections.id]
            val prepared = connection[Connections.mode] == "new" && connection[Connections.boundAt] == null
            if (confirm && (role != null || prepared) && connection[Connections.connectedAt] == null) {
                Connections.update({ Connections.id eq id }) { it[connectedAt] = ts(clock.nowMicros()) }
            }
            ProjectConnectionContext(
                id, when { prepared -> "unprovisioned"; role != null -> "bound"; else -> "unavailable" },
                currentId.takeIf { role != null },
                if (prepared) connection[Connections.proposedName] else current?.get(ProjectsTable.name).takeIf { role != null }, role
            )
        }

    private fun decodeCursor(cursor: String, projectId: UUID): Pair<OffsetDateTime, UUID> {
        fun invalid(): Nothing = rule("cursor", "유효한 프로젝트 커서가 아닙니다")
        if (cursor.length > 256) invalid()
        val parts = try {
            java.util.Base64.getUrlDecoder().decode(cursor).toString(Charsets.UTF_8).split('|')
        } catch (_: IllegalArgumentException) { invalid() }
        if (parts.size != 3 || parts[0] != projectId.toString()) invalid()
        val time = try { OffsetDateTime.parse(parts[1]) } catch (_: java.time.format.DateTimeParseException) { invalid() }
        return time to (Fields.uuidOrNull(parts[2]) ?: invalid())
    }

    suspend fun listDesignFiles(userId: UUID, projectId: UUID, limit: Int, cursor: String?): DesignFilesPageDto = dbQuery(database()) {
        requireMember(projectId, userId)
        if (limit !in 1..100) rule("limit", "1~100이어야 합니다")
        val query = Files.selectAll().where { Files.projectId eq projectId }
        if (cursor != null) {
            val (time, id) = decodeCursor(cursor, projectId)
            query.andWhere { (Files.updatedAt less time) or ((Files.updatedAt eq time) and (Files.id greater id)) }
        }
        val rows = query.orderBy(Files.updatedAt to SortOrder.DESC, Files.id to SortOrder.ASC)
            .limit(limit + 1).map(::summary)
        val page = rows.take(limit)
        val next = if (rows.size > limit) page.last().let {
            java.util.Base64.getUrlEncoder().withoutPadding().encodeToString("$projectId|${it.updatedAt}|${it.documentId}".toByteArray())
        } else null
        DesignFilesPageDto(page, next)
    }

    private fun replay(user: UUID, project: UUID, operation: UUID, hash: ByteArray): String? {
        val row = Operations.selectAll().where {
            (Operations.userId eq user) and (Operations.projectId eq project) and (Operations.operationId eq operation)
        }.singleOrNull() ?: return null
        if (!row[Operations.requestHash].contentEquals(hash)) {
            throw Conflict("OPERATION_CONFLICT", "같은 작업 ID에 다른 요청이 있습니다.",
                buildJsonObject { put("operationId", operation.toString()) })
        }
        return row[Operations.result]
    }

    private fun record(user: UUID, project: UUID, operation: UUID, hash: ByteArray, result: String) {
        TransactionManager.current().exec(
            """INSERT INTO document_operations(user_id,project_id,operation_id,request_hash,result_json)
               VALUES (?,?,?,?,CAST(? AS jsonb))""",
            listOf(UUIDColumnType() to user, UUIDColumnType() to project, UUIDColumnType() to operation,
                Operations.requestHash.columnType to hash, TextColumnType() to result)
        )
    }

    suspend fun createDesignFile(userId: UUID, projectId: UUID, request: DesignFileCreateRequest): CreateDesignFileResult =
        dbQuery(database()) {
            val project = lockProject(projectId)
            requireWriter(projectId, userId)
            replay(userId, projectId, request.operationId, request.hash)?.let {
                return@dbQuery CreateDesignFileResult(Json.decodeFromString(it), false)
            }
            insertFile(projectId, userId, request.document, request.fileKey, request.title,
                movePointer = project[ProjectsTable.documentId] == null)
            val file = readFile(projectId, request.document.req.documentId)
            record(userId, projectId, request.operationId, request.hash, Json.encodeToString(file))
            CreateDesignFileResult(file, true)
        }

    private fun updateFile(projectId: UUID, documentId: UUID, userId: UUID, source: String, now: OffsetDateTime, title: String? = null) {
        check(Files.update({ fileWhere(projectId, documentId) }) {
            it.update(revision, revision + 1L)
            it[updatedAt] = now
            it[updatedBy] = userId
            it[Files.writeSource] = source
            if (title != null) it[Files.title] = title
        } == 1)
    }

    suspend fun renameDesignFile(userId: UUID, projectId: UUID, documentId: UUID, request: DesignFileRenameRequest): FileSummaryDto {
        val hash = FileRequests.hash("rename:$documentId:${request.baseDocumentRevision}:${request.title}")
        return dbQuery(database()) {
            lockProject(projectId)
            requireWriter(projectId, userId)
            replay(userId, projectId, request.operationId, hash)?.let { return@dbQuery Json.decodeFromString<FileResponse>(it).file }
            val row = fileRow(projectId, documentId)
            if (row[Files.revision] != request.baseDocumentRevision) {
                throw Conflict("DOCUMENT_REVISION_CONFLICT", "파일이 먼저 변경되었습니다.", buildJsonObject {
                    put("documentId", documentId.toString())
                    put("currentDocumentRevision", row[Files.revision])
                })
            }
            val file = if (request.title == row[Files.title]) summary(row) else {
                val now = ts(clock.nowMicros())
                updateFile(projectId, documentId, userId, SOURCE_USER, now, request.title)
                ProjectsTable.update({ ProjectsTable.id eq projectId }) { it[updatedAt] = now }
                summary(fileRow(projectId, documentId))
            }
            record(userId, projectId, request.operationId, hash, Json.encodeToString(FileResponse(file)))
            file
        }
    }

    private fun documentReplaced(current: UUID?) = Conflict(
        "DOCUMENT_REPLACED",
        "문서가 새로 바뀌었습니다.",
        buildJsonObject { put("currentDocumentId", current?.toString()) }
    )

    private fun checkDocument(projectId: UUID, id: UUID, current: UUID?, documentAccess: Boolean) {
        if (current == id) return
        if (!documentAccess) throw documentReplaced(current)
        if (Files.select(Files.id).where { fileWhere(projectId, id) }.empty()) throw projectNotFound()
    }

    private fun frameWhere(projectId: UUID, documentId: UUID, key: FrameKey): Op<Boolean> =
        (FramesTable.projectId eq projectId) and (FramesTable.documentId eq documentId) and
            (FramesTable.variantId eq key.variantId) and (FramesTable.stateId eq key.stateId)

    private fun historyWhere(projectId: UUID, documentId: UUID, key: FrameKey): Op<Boolean> =
        (FrameHistoryTable.projectId eq projectId) and (FrameHistoryTable.documentId eq documentId) and
            (FrameHistoryTable.variantId eq key.variantId) and (FrameHistoryTable.stateId eq key.stateId)

    /** R9·R19 409. `f`에는 revision·updatedAt·updatedBy·writeSource가 있어야 한다 */
    private fun revisionConflict(f: ResultRow): Conflict {
        val by = f[FramesTable.updatedBy]?.let { userRefs(listOf(it))[it] }
        return Conflict(
            "REVISION_CONFLICT",
            "다른 사람이 먼저 저장했습니다.",
            buildJsonObject {
                put("currentRevision", f[FramesTable.revision])
                put("updatedAt", iso(f[FramesTable.updatedAt]))
                put("updatedBy", userJson(by) ?: JsonNull)
                put("source", f[FramesTable.writeSource])
            }
        )
    }

    /**
     * R8. 본문은 gzip 그대로 돌려준다(해제는 호출자가 트랜잭션 밖에서).
     * [writer] = F6-3 AI 쓰기 전 읽기: viewer는 검증보다 먼저 403(READ_ONLY)
     */
    suspend fun getFrame(userId: UUID, projectId: UUID, documentId: UUID, key: FrameKey, writer: Boolean = false, documentAccess: Boolean = false): FrameRow = dbQuery(database()) {
        if (writer) requireWriter(projectId, userId) else requireMember(projectId, userId)
        val current = projectRow(projectId, ForUpdateOption.PostgreSQL.ForShare())[ProjectsTable.documentId]
        checkDocument(projectId, documentId, current, documentAccess)
        val f = FramesTable.selectAll().where { frameWhere(projectId, documentId, key) }.singleOrNull()
            ?: throw NotFoundException(FRAME_NOT_FOUND)
        val by = f[FramesTable.updatedBy]
        FrameRow(
            documentId = documentId,
            variantId = key.variantId,
            stateId = key.stateId,
            revision = f[FramesTable.revision],
            updatedAt = iso(f[FramesTable.updatedAt]),
            updatedBy = by?.let { userRefs(listOf(it))[it] },
            source = f[FramesTable.writeSource],
            contentGz = f[FramesTable.content]
        )
    }

    private class ReplayBody(val bytes: ByteArray) : RuntimeException()
    private data class ReplayCheck(val bytes: ByteArray, val matches: Boolean)

    /**
     * R9 프레임 저장(W8·W9·W12, §6). 잠금 순서: 프로젝트 → 프레임.
     * 재생(같은 saveId, revision = base+1)은 새 쓰기 없이 같은 결과를 준다.
     * F6-2 §3.1-④: 복원(R19)·AI 쓰기(F6-3)도 이 함수만 쓴다. `source` = 새 본문을 쓴 쪽,
     * `forceSnapshot` = W12 조건과 무관하게 덮어쓰이기 직전 본문을 남긴다(복원도 되돌릴 수 있게)
     */
    suspend fun saveFrame(
        userId: UUID,
        projectId: UUID,
        documentId: UUID,
        key: FrameKey,
        req: FramePutRequest,
        contentGz: ByteArray,
        refs: Set<String>,
        source: String = SOURCE_USER,
        forceSnapshot: Boolean = false,
        documentAccess: Boolean = false,
        projectTokenId: UUID? = null,
        restoreMeta: FrameInput? = null
    ): FrameSaveDto {
        suspend fun save(replay: ReplayCheck?) = dbQuery(database()) {
            val current = lockProject(projectId)[ProjectsTable.documentId]
            if (projectTokenId != null) {
                val connection = projectConnection(userId, projectTokenId, lock = true)
                if (connection[Connections.projectId] != projectId) throw projectNotFound()
            }
            requireWriter(projectId, userId)
            checkDocument(projectId, documentId, current, documentAccess || projectTokenId != null)
            val f = FramesTable.select(
                FramesTable.revision, FramesTable.contentBytes, FramesTable.updatedBy, FramesTable.writeSource,
                FramesTable.lastSaveId, FramesTable.updatedAt
            ).where { frameWhere(projectId, documentId, key) }.singleOrNull()
                ?: throw NotFoundException(FRAME_NOT_FOUND)
            val revision = f[FramesTable.revision]
            if (revision != req.baseRevision) {
                if (revision == req.baseRevision + 1 && f[FramesTable.lastSaveId] == req.saveId) {
                    if (projectTokenId != null) {
                        val stored = FramesTable.select(FramesTable.content)
                            .where { frameWhere(projectId, documentId, key) }.single()[FramesTable.content]
                        if (!stored.contentEquals(contentGz)) {
                            if (replay == null) throw ReplayBody(stored)
                            if (!replay.matches || !stored.contentEquals(replay.bytes)) throw revisionConflict(f)
                        }
                    }
                    return@dbQuery FrameSaveDto(revision, iso(f[FramesTable.updatedAt]))
                }
                throw revisionConflict(f)
            }
            requireAssets(projectId, refs)

            val nowInstant = clock.nowMicros()
            val now = ts(nowInstant)
            // W12: 덮어쓰이기 직전 상태를 남길지 — 강제(복원) / 이력 없음 / 최근 스냅샷이 10분 이상 / 직전 저장자가 다름 /
            // 직전 source가 이번 source와 다름
            val history = FrameHistoryTable.select(FrameHistoryTable.revision, FrameHistoryTable.contentBytes, FrameHistoryTable.createdAt)
                .where { historyWhere(projectId, documentId, key) }
                .orderBy(FrameHistoryTable.revision to SortOrder.DESC)
                .toList()
            val last = history.maxOfOrNull { it[FrameHistoryTable.createdAt].toInstant() }
            val snapshot = forceSnapshot ||
                last == null ||
                !last.isAfter(nowInstant.minus(SNAPSHOT_INTERVAL)) ||
                f[FramesTable.updatedBy] != userId ||
                f[FramesTable.writeSource] != source
            // 스냅샷을 넣으면 최근 HISTORY_KEEP개 밖으로 밀리는 것들
            val evicted = if (snapshot) history.drop(HISTORY_KEEP - 1) else emptyList()
            val oldBytes = f[FramesTable.contentBytes].toLong()
            val delta = contentGz.size - oldBytes +
                (if (snapshot) oldBytes else 0L) -
                evicted.sumOf { it[FrameHistoryTable.contentBytes].toLong() }
            quotaCheck(projectId, delta, limitsOf)

            if (snapshot) {
                // 본문 바이트는 DB 안에서 옮긴다(앱으로 읽어 오지 않는다)
                val sql = """
                    INSERT INTO frame_history (project_id, document_id, variant_id, state_id, revision, content, content_bytes, source, author_id, created_at, frame_meta)
                    SELECT project_id, document_id, variant_id, state_id, revision, content, content_bytes, source, updated_by, CAST(? AS timestamptz),
                        jsonb_build_object('label', label, 'kind', kind, 'baseStateId', base_state_id, 'actions', actions::jsonb)
                    FROM frames WHERE project_id = ? AND document_id = ? AND variant_id = ? AND state_id = ?
                """.trimIndent()
                TransactionManager.current().exec(
                    sql,
                    listOf(
                        TextColumnType() to now.toString(),
                        UUIDColumnType() to projectId,
                        UUIDColumnType() to documentId,
                        TextColumnType() to key.variantId,
                        TextColumnType() to key.stateId
                    )
                )
                if (evicted.isNotEmpty()) {
                    val gone = evicted.map { it[FrameHistoryTable.revision] }
                    FrameHistoryTable.deleteWhere { historyWhere(projectId, documentId, key) and (FrameHistoryTable.revision inList gone) }
                }
            }

            if (restoreMeta != null) {
                val variants = mergedVariants(readFile(projectId,documentId),listOf(restoreMeta))
                val value = Json.encodeToString(variants)
                Files.update({ fileWhere(projectId,documentId) }) { it[Files.variants] = value }
                if (current == documentId) ProjectsTable.update({ ProjectsTable.id eq projectId }) { it[documentVariants] = value }
            }
            val updated = FramesTable.update({ frameWhere(projectId, documentId, key) and (FramesTable.revision eq req.baseRevision) }) {
                if (restoreMeta != null) {
                    it[label] = restoreMeta.label
                    it[kind] = restoreMeta.kind
                    it[baseStateId] = restoreMeta.baseStateId
                    it[actions] = Json.encodeToString(restoreMeta.actions)
                }
                it[content] = contentGz
                it[contentBytes] = contentGz.size
                it[FramesTable.revision] = req.baseRevision + 1
                it[lastSaveId] = req.saveId
                it[updatedAt] = now
                it[updatedBy] = userId
                it[writeSource] = source
            }
            // 프로젝트 행 잠금 아래에서 revision을 확인했으므로 항상 1행이다(조건부 WHERE는 이중 방어)
            check(updated == 1) { "프레임 revision 갱신 0행" }
            updateFile(projectId, documentId, userId, source, now)
            ProjectsTable.update({ ProjectsTable.id eq projectId }) { it[updatedAt] = now }
            FrameSaveDto(req.baseRevision + 1, iso(now))
        }
        return try {
            save(null)
        } catch (pending: ReplayBody) {
            // JSON 비교는 잠금 밖에서 한다. 재진입 시 권한과 같은 head를 다시 확인한다.
            val stored = Json.parseToJsonElement(FrameContent.gunzip(pending.bytes))
            save(ReplayCheck(pending.bytes, stored == req.content))
        }
    }

    // ── 이력(F6-2 §3.1 R17~R19) ──

    private fun historyNotFound() = NotFoundException(HISTORY_NOT_FOUND)

    private sealed interface RestoreRead {
        class Replay(val saved: FrameSaveDto) : RestoreRead
        class Snapshot(val contentGz: ByteArray, val meta: String?) : RestoreRead
    }

    /** 멤버·현재 문서·프레임 존재 확인(같은 dbQuery 안). 프레임 행을 돌려준다 */
    private fun frameHead(userId: UUID, projectId: UUID, documentId: UUID, key: FrameKey, writer: Boolean, documentAccess: Boolean): ResultRow {
        if (writer) requireWriter(projectId, userId) else requireMember(projectId, userId)
        val current = projectRow(projectId, ForUpdateOption.PostgreSQL.ForShare())[ProjectsTable.documentId]
        checkDocument(projectId, documentId, current, documentAccess)
        return FramesTable.select(
            FramesTable.revision, FramesTable.updatedAt, FramesTable.updatedBy, FramesTable.writeSource, FramesTable.lastSaveId
        ).where { frameWhere(projectId, documentId, key) }.singleOrNull() ?: throw NotFoundException(FRAME_NOT_FOUND)
    }

    /** R17. 최근 [HISTORY_KEEP]개, revision 내림차순 */
    suspend fun listHistory(userId: UUID, projectId: UUID, documentId: UUID, key: FrameKey, documentAccess: Boolean = false): HistoryListDto = dbQuery(database()) {
        val f = frameHead(userId, projectId, documentId, key, writer = false, documentAccess = documentAccess)
        val rows = FrameHistoryTable.select(
            FrameHistoryTable.revision, FrameHistoryTable.createdAt, FrameHistoryTable.authorId,
            FrameHistoryTable.writeSource, FrameHistoryTable.contentBytes
        )
            .where { historyWhere(projectId, documentId, key) }
            .orderBy(FrameHistoryTable.revision to SortOrder.DESC)
            .limit(HISTORY_KEEP)
            .toList()
        val users = userRefs(rows.mapNotNull { it[FrameHistoryTable.authorId] } + listOfNotNull(f[FramesTable.updatedBy]))
        HistoryListDto(
            current = HistoryCurrent(
                revision = f[FramesTable.revision],
                updatedAt = iso(f[FramesTable.updatedAt]),
                updatedBy = f[FramesTable.updatedBy]?.let { users[it] },
                source = f[FramesTable.writeSource]
            ),
            items = rows.map {
                HistoryItem(
                    revision = it[FrameHistoryTable.revision],
                    createdAt = iso(it[FrameHistoryTable.createdAt]),
                    author = it[FrameHistoryTable.authorId]?.let { id -> users[id] },
                    source = it[FrameHistoryTable.writeSource],
                    contentBytes = it[FrameHistoryTable.contentBytes]
                )
            }
        )
    }

    /** R18. 본문은 gzip 그대로(해제는 호출자가 트랜잭션 밖에서) */
    suspend fun getHistory(userId: UUID, projectId: UUID, documentId: UUID, key: FrameKey, revision: Long, documentAccess: Boolean = false): HistoryRow =
        dbQuery(database()) {
            frameHead(userId, projectId, documentId, key, writer = false, documentAccess = documentAccess)
            val h = FrameHistoryTable.selectAll()
                .where { historyWhere(projectId, documentId, key) and (FrameHistoryTable.revision eq revision) }
                .singleOrNull() ?: throw historyNotFound()
            val author = h[FrameHistoryTable.authorId]
            HistoryRow(
                item = HistoryItem(
                    revision = revision,
                    createdAt = iso(h[FrameHistoryTable.createdAt]),
                    author = author?.let { userRefs(listOf(it))[it] },
                    source = h[FrameHistoryTable.writeSource],
                    contentBytes = h[FrameHistoryTable.contentBytes]
                ),
                contentGz = h[FrameHistoryTable.content]
            )
        }

    /**
     * R19 복원: 스냅샷 본문을 새 revision으로 쓴다(클라이언트는 본문을 보내지 않는다).
     * ① 읽기 트랜잭션: 권한·문서·프레임·같은 saveId 재생(이미 밀려난 이력이어도 200)·base 확인 후 스냅샷 gzip을 읽는다.
     * ② 트랜잭션 밖: 해제·구조 검증으로 참조 자산을 얻는다(requireAssets 이중 방어).
     * ③ [saveFrame] 하나로 쓴다 — 잠금 순서·base 확인·W9 재생·W18 상한을 그대로 물려받고, 직전 본문은 강제 스냅샷
     */
    suspend fun restoreHistory(
        userId: UUID,
        projectId: UUID,
        documentId: UUID,
        key: FrameKey,
        revision: Long,
        baseRevision: Long,
        saveId: UUID,
        documentAccess: Boolean = false
    ): FrameSaveDto {
        val read = dbQuery(database()) {
            lockProject(projectId)
            val f = frameHead(userId, projectId, documentId, key, writer = true, documentAccess = documentAccess)
            if (f[FramesTable.revision] == baseRevision + 1 && f[FramesTable.lastSaveId] == saveId) {
                return@dbQuery RestoreRead.Replay(FrameSaveDto(f[FramesTable.revision], iso(f[FramesTable.updatedAt])))
            }
            // 이력 조회보다 먼저: 동시 저장이 이 revision을 밀어냈어도 404가 아니라 R9와 같은 409를 준다
            if (f[FramesTable.revision] != baseRevision) throw revisionConflict(f)
            val row = FrameHistoryTable.select(FrameHistoryTable.content,FrameHistoryTable.frameMeta)
                .where { historyWhere(projectId, documentId, key) and (FrameHistoryTable.revision eq revision) }
                .singleOrNull() ?: throw historyNotFound()
            RestoreRead.Snapshot(row[FrameHistoryTable.content],row[FrameHistoryTable.frameMeta])
        }
        if (read is RestoreRead.Replay) return read.saved
        check(read is RestoreRead.Snapshot)
        val gz = read.contentGz
        val meta = read.meta?.let {
            val o = Json.parseToJsonElement(it).jsonObject
            FrameInput(key.variantId,key.stateId,Fields.str(o,"label"),Fields.str(o,"kind"),Fields.strOrNull(o,"baseStateId"),
                Fields.arr(o,"actions").map(Requests::action),emptyFrameContent)
        }
        val content = Json.parseToJsonElement(FrameContent.gunzip(gz)).jsonObject
        val refs = FrameContent.validateFrame(content, "content")
        return saveFrame(
            userId, projectId, documentId, key,
            FramePutRequest(baseRevision, saveId, content), gz, refs,
            source = SOURCE_USER, forceSnapshot = true, documentAccess = documentAccess, restoreMeta = meta
        )
    }
}
