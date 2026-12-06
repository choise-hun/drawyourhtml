package dyh.workspace

import dyh.api.Conflict
import dyh.api.NotFoundException
import dyh.api.ServiceUnavailableException
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.ProjectPartsTable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import java.time.Clock
import java.util.UUID

/** 검증·재직렬화·gzip을 마친 파츠(트랜잭션 밖에서 만든다) */
class PreparedPart(val req: PartPutRequest, val refs: Set<String>, val nodesGz: ByteArray)

/**
 * 파츠 동기화(W22). 만들기·지우기만 있다(수정 없음 → revision 없음). 같은 id 재전송은 내용 비교 없이 재생.
 */
class PartService(
    private val db: Database?,
    private val clock: Clock = Clock.systemUTC(),
    private val limitsOf: (Plan) -> PlanLimits = PlanLimits::of
) {
    companion object {
        const val MAX_PARTS = 200
        const val PART_NOT_FOUND = "파츠를 찾을 수 없습니다."

        /** 리프 규칙(§4.3)·썸네일 참조 + 재직렬화 + gzip */
        fun prepare(req: PartPutRequest): PreparedPart {
            val refs = linkedSetOf(req.thumbnailHash)
            refs += FrameContent.validateLeaves(req.nodes, "nodes")
            return PreparedPart(req, refs, FrameContent.gzip(FrameContent.encode(req.nodes)))
        }
    }

    private fun database(): Database = db ?: throw ServiceUnavailableException()

    private fun summaries(where: Op<Boolean>): List<PartSummary> {
        val t = ProjectPartsTable
        val rows = t.select(t.id, t.name, t.sourceKind, t.thumbnailSha256, t.width, t.height, t.createdAt, t.createdBy)
            .where { where }
            .orderBy(t.createdAt to SortOrder.DESC, t.id to SortOrder.ASC)
            .toList()
        val users = userRefs(rows.mapNotNull { it[t.createdBy] })
        return rows.map {
            PartSummary(
                id = it[t.id].toString(),
                name = it[t.name],
                sourceKind = it[t.sourceKind],
                thumbnailAsset = "sha256:" + it[t.thumbnailSha256],
                width = it[t.width],
                height = it[t.height],
                createdAt = iso(it[t.createdAt]),
                createdBy = it[t.createdBy]?.let { id -> users[id] }
            )
        }
    }

    /** R13: 본문 제외, createdAt 내림차순(같으면 id) */
    suspend fun list(userId: UUID, projectId: UUID): List<PartSummary> = dbQuery(database()) {
        requireMember(projectId, userId)
        summaries(ProjectPartsTable.projectId eq projectId)
    }

    /** R14: gzip 바이트. 다른 프로젝트의 파츠 id도 404 */
    suspend fun get(userId: UUID, projectId: UUID, partId: UUID): ByteArray = dbQuery(database()) {
        requireMember(projectId, userId)
        ProjectPartsTable.select(ProjectPartsTable.nodes)
            .where { (ProjectPartsTable.id eq partId) and (ProjectPartsTable.projectId eq projectId) }
            .singleOrNull()?.get(ProjectPartsTable.nodes) ?: throw NotFoundException(PART_NOT_FOUND)
    }

    /** R15. `true` = 새로 만듦(201). 재생은 개수 상한보다 먼저 판정한다 */
    suspend fun put(userId: UUID, projectId: UUID, partId: UUID, part: PreparedPart): Pair<PartSummary, Boolean> = dbQuery(database()) {
        // 권한 변경·재생 판정·개수 검사·삽입을 같은 프로젝트 잠금으로 직렬화한다
        lockProject(projectId)
        requireWriter(projectId, userId)
        val now = ts(clock.nowMicros())
        repeat(2) {
            val owner = ProjectPartsTable.select(ProjectPartsTable.projectId)
                .where { ProjectPartsTable.id eq partId }
                .singleOrNull()?.get(ProjectPartsTable.projectId)
            if (owner != null) {
                if (owner != projectId) throw Conflict("ID_CONFLICT", "이미 쓰인 파츠 id입니다.")
                return@dbQuery summaries(ProjectPartsTable.id eq partId).single() to false
            }
            val count = ProjectPartsTable.selectAll().where { ProjectPartsTable.projectId eq projectId }.count()
            if (count >= MAX_PARTS) {
                throw Conflict(
                    "PART_LIMIT",
                    "파츠는 프로젝트당 ${MAX_PARTS}개까지 저장할 수 있습니다.",
                    buildJsonObject { put("limit", MAX_PARTS) }
                )
            }
            requireAssets(projectId, part.refs)
            quotaCheck(projectId, part.nodesGz.size.toLong(), limitsOf)
            val req = part.req
            val inserted = ProjectPartsTable.insertIgnore {
                it[id] = partId
                it[ProjectPartsTable.projectId] = projectId
                it[name] = req.name
                it[sourceKind] = req.sourceKind
                it[thumbnailSha256] = req.thumbnailHash
                it[width] = req.width
                it[height] = req.height
                it[nodes] = part.nodesGz
                it[nodesBytes] = part.nodesGz.size
                it[createdBy] = userId
                it[createdAt] = now
            }.insertedCount
            if (inserted == 1) return@dbQuery summaries(ProjectPartsTable.id eq partId).single() to true
            // 같은 id 동시 생성에 졌다: 처음 조회부터 한 번 더
        }
        error("파츠 생성 재시도 실패")
    }

    /** R16: 없는 파츠·다른 프로젝트 파츠 id도 204(멱등) */
    suspend fun delete(userId: UUID, projectId: UUID, partId: UUID) = dbQuery(database()) {
        lockProject(projectId)
        requireWriter(projectId, userId)
        ProjectPartsTable.deleteWhere { (id eq partId) and (ProjectPartsTable.projectId eq projectId) }
        Unit
    }
}
