package dyh.collaboration

import dyh.api.ApiException
import dyh.api.Conflict
import dyh.api.Forbidden
import dyh.api.ServiceUnavailableException
import dyh.auth.AuthContext
import dyh.auth.AuthenticatedUser
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.change
import dyh.db.first
import dyh.db.statement
import dyh.user.UserService
import dyh.workspace.Role
import dyh.workspace.lockProject
import dyh.workspace.nowMicros
import dyh.workspace.requireMember
import dyh.workspace.roleOf
import dyh.workspace.ts
import io.ktor.http.HttpStatusCode
import kotlinx.serialization.Serializable
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.Transaction
import java.sql.ResultSet
import java.sql.SQLException
import java.time.Clock
import java.time.Duration
import java.time.OffsetDateTime
import java.util.UUID

internal fun collaborationUnavailable() = ServiceUnavailableException("잠시 뒤 다시 시도해 주세요.", "COLLAB_UNAVAILABLE")
internal fun inviteNotFound() = ApiException(HttpStatusCode.NotFound, "INVITE_NOT_FOUND", "유효한 초대를 찾을 수 없어요.")
private fun limit() = ApiException(HttpStatusCode.TooManyRequests, "COLLAB_LIMIT", "잠시 뒤 다시 시도해 주세요.")

@Serializable
internal data class Member(val userId: String, val displayName: String, val role: String, val version: String)

@Serializable
internal data class Invite(
    val invitationId: String,
    val email: String,
    val role: String,
    val createdAt: String,
    val expiresAt: String,
    val status: String,
)

@Serializable
internal data class Sharing(val members: List<Member>, val invites: List<Invite>)

@Serializable
internal data class Accepted(val projectId: String, val role: String)

private data class Invitation(
    val id: UUID,
    val project: UUID,
    val email: String,
    val role: String,
    val key: String,
    val expiresAt: OffsetDateTime,
    val revoked: Boolean,
    val acceptedBy: UUID?,
) {
    fun openAt(now: OffsetDateTime) = !revoked && expiresAt.isAfter(now)
}

private fun ResultSet.uuid(name: String): UUID = getObject(name, UUID::class.java)
private fun ResultSet.time(name: String): OffsetDateTime = getObject(name, OffsetDateTime::class.java)

private fun ResultSet.member() = Member(
    uuid("user_id").toString(), getString("display_name"), getString("role"), uuid("version").toString(),
)

private fun ResultSet.invite() = Invite(
    uuid("id").toString(), getString("email_normalized"), getString("role"),
    time("created_at").toInstant().toString(), time("expires_at").toInstant().toString(),
    getString("status").let { if (it == "sending") "queued" else it },
)

private const val MEMBERS = """
    SELECT m.user_id, u.display_name, m.role, m.version
    FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=?
"""
private const val INVITES = """
    SELECT i.id, i.email_normalized, i.role, i.created_at, i.expires_at, m.status
    FROM project_invitations i JOIN project_invitation_mail m ON m.invitation_id=i.id
"""
private const val PENDING = "accepted_at IS NULL AND revoked_at IS NULL"

internal fun cancelInvitationMail(id: UUID) {
    change(
        """UPDATE project_invitation_mail SET status='cancelled', lease_id=NULL, lease_until=NULL
            WHERE invitation_id=? AND status IN ('queued','sending')""", id,
    )
}

internal class CollaborationService(
    private val db: Database,
    private val config: CollaborationConfig,
    private val users: UserService,
    private val clock: Clock,
) {
    private suspend fun <T> query(block: suspend Transaction.() -> T): T = try {
        dbQuery(db, block)
    } catch (e: SQLException) {
        val state = e.sqlState.orEmpty()
        if (state.startsWith("08") || state.startsWith("40") || state in setOf("55P03", "57014", "57P01", "53300")) {
            throw collaborationUnavailable()
        }
        // DB 예외에는 초대 주소와 SQL 파라미터가 포함될 수 있다.
        throw IllegalStateException("Collaboration database operation failed")
    }

    private fun requireOwner(project: UUID, user: UUID) {
        if (requireMember(project, user) != Role.OWNER) {
            throw Forbidden("OWNER_ONLY", "소유자만 공유 권한을 바꿀 수 있어요.")
        }
    }

    suspend fun authorizeOwner(project: UUID, user: UUID) = query { requireOwner(project, user) }

    private suspend fun <T> ownerWrite(project: UUID, user: UUID, block: () -> T): T = query {
        lockProject(project)
        requireOwner(project, user)
        block()
    }

    suspend fun sharing(project: UUID, user: UUID): Sharing = query {
        requireMember(project, user)
        // 변경과 프로젝트 삭제를 막고 멤버·초대를 같은 권한 스냅샷으로 읽는다.
        first("SELECT id FROM projects WHERE id=? FOR SHARE", project) { true }
        val role = requireMember(project, user)
        val members = statement(
            "$MEMBERS ORDER BY (m.role='owner') DESC, u.display_name, m.user_id", project,
        ) { stmt -> stmt.executeQuery().use { rows -> buildList { while (rows.next()) add(rows.member()) } } }
        val invites = if (role != Role.OWNER) emptyList() else statement(
            "$INVITES WHERE i.project_id=? AND $PENDING AND i.expires_at>? ORDER BY i.created_at DESC, i.id",
            project, ts(clock.nowMicros()),
        ) { stmt -> stmt.executeQuery().use { rows -> buildList { while (rows.next()) add(rows.invite()) } } }
        Sharing(members, invites)
    }

    private fun invitation(id: UUID): Invitation? =
        first("SELECT * FROM project_invitations WHERE id=?", id) {
            Invitation(id, it.uuid("project_id"), it.getString("email_normalized"), it.getString("role"),
                it.getString("key_id"), it.time("expires_at"), it.getObject("revoked_at") != null,
                it.getObject("accepted_by", UUID::class.java))
        }

    private fun readInvite(id: UUID) = checkNotNull(first("$INVITES WHERE i.id=?", id, read = ResultSet::invite))

    suspend fun issue(project: UUID, user: UUID, id: UUID, email: String, role: Role): Pair<Invite, Boolean> =
        ownerWrite(project, user) {
            // 소유자 일일 한도는 프로젝트 삭제/동시 발급과 무관하게 유지한다.
            first("SELECT pg_advisory_xact_lock(7042, hashtext(?))", user.toString()) { Unit }
            val now = ts(clock.nowMicros())
            val existing = invitation(id)
            if (existing != null) {
                if (existing.project != project || existing.email != email || existing.role != role.db) throw requestConflict()
                if (!existing.openAt(now) || existing.acceptedBy != null) {
                    throw Conflict("INVITE_CLOSED", "종료된 초대예요.")
                }
                return@ownerWrite readInvite(id) to false
            }
            val expired = statement(
                """UPDATE project_invitations SET revoked_at=? WHERE project_id=? AND email_normalized=?
                    AND $PENDING AND expires_at<=? RETURNING id""", now, project, email, now,
            ) { stmt -> stmt.executeQuery().use { rows -> if (rows.next()) rows.uuid("id") else null } }
            if (expired != null) cancelInvitationMail(expired)
            if (first(
                    "SELECT 1 FROM project_invitations WHERE project_id=? AND email_normalized=? AND $PENDING",
                    project, email,
                ) { true } == true
            ) throw Conflict("INVITE_PENDING", "이미 대기 중인 초대예요.")

            val pending = first(
                "SELECT count(*) FROM project_invitations WHERE project_id=? AND $PENDING AND expires_at>?",
                project, now,
            ) { it.getInt(1) }
            if (checkNotNull(pending) >= 20) throw limit()

            val day = now.toLocalDate()
            val counted = change(
                """INSERT INTO collaboration_invite_daily(owner_id, day_utc, issued) VALUES (?,?,1)
                    ON CONFLICT (owner_id, day_utc) DO UPDATE SET issued=collaboration_invite_daily.issued+1
                    WHERE collaboration_invite_daily.issued<20""", user, day,
            )
            if (counted == 0) {
                val seconds = Duration.between(now, day.plusDays(1).atStartOfDay().atOffset(now.offset)).toSeconds() + 1
                throw DailyInvitationLimit(seconds)
            }

            val inserted = change(
                """INSERT INTO project_invitations(id, project_id, inviter_id, email_normalized, role, created_at, expires_at, key_id)
                    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING""",
                id, project, user, email, role.db, now, now.plusDays(7), config.keys.currentId,
            )
            if (inserted == 0) throw requestConflict()
            change(
                "INSERT INTO project_invitation_mail(invitation_id, status, next_attempt_at) VALUES (?,'queued',?)", id, now,
            )
            readInvite(id) to true
        }

    private fun requestConflict() = Conflict("REQUEST_ID_CONFLICT", "요청 정보가 바뀌었어요.")

    suspend fun revoke(project: UUID, user: UUID, id: UUID) = ownerWrite(project, user) {
        val invite = invitation(id)?.takeIf { it.project == project } ?: return@ownerWrite
        if (invite.acceptedBy != null) throw Conflict("INVITE_ACCEPTED", "이미 수락한 초대예요.")
        change("UPDATE project_invitations SET revoked_at=? WHERE id=? AND revoked_at IS NULL", ts(clock.nowMicros()), id)
        cancelInvitationMail(id)
    }

    suspend fun accept(auth: AuthContext, authorization: String, token: String): Accepted {
        val user = auth.userId
        val id = collaborationUuid(token.substringBefore('.')) ?: throw inviteNotFound()
        val candidate = query { invitation(id) } ?: throw inviteNotFound()
        if (!candidate.openAt(ts(clock.nowMicros())) || !config.keys.verify(id, candidate.key, token) ||
            (candidate.acceptedBy != null && candidate.acceptedBy != user)
        ) throw inviteNotFound()
        val email = config.verifiedEmail.lookup(user, authorization)?.let(::normalizeEmail) ?: throw inviteNotFound()
        if (email != candidate.email) throw inviteNotFound()

        return query {
            if (first("SELECT id FROM projects WHERE id=? FOR NO KEY UPDATE", candidate.project) { true } != true) {
                throw inviteNotFound()
            }
            val now = ts(clock.nowMicros())
            val invite = invitation(id)?.takeIf {
                it.project == candidate.project && it.openAt(now) && it.email == email &&
                    config.keys.verify(id, it.key, token)
            } ?: throw inviteNotFound()
            val role = roleOf(invite.project, user)
            if (invite.acceptedBy != null) {
                if (invite.acceptedBy != user || role == null) throw inviteNotFound()
                return@query Accepted(invite.project.toString(), role.db)
            }
            if (role == null) {
                val members = first(
                    "SELECT count(*) FROM project_members WHERE project_id=? AND role<>'owner'", invite.project,
                ) { it.getInt(1) }
                if (checkNotNull(members) >= 50) throw limit()
                users.ensureUserInTransaction(AuthenticatedUser(user, email, auth.displayName))
                change("INSERT INTO project_members(project_id, user_id, role) VALUES (?,?,?)", invite.project, user, invite.role)
            }
            change("UPDATE project_invitations SET accepted_at=?, accepted_by=? WHERE id=?", now, user, id)
            cancelInvitationMail(id)
            Accepted(invite.project.toString(), role?.db ?: invite.role)
        }
    }

    private fun member(project: UUID, target: UUID): Member? =
        first("$MEMBERS AND m.user_id=?", project, target, read = ResultSet::member)

    private fun checkVersion(member: Member, expected: UUID) {
        if (member.role == Role.OWNER.db) throw Conflict("OWNER_IMMUTABLE", "소유자의 역할은 바꾸거나 제거할 수 없어요.")
        if (member.version != expected.toString()) throw Conflict("ROLE_CHANGED", "현재 역할을 다시 확인해 주세요.")
    }

    suspend fun changeRole(project: UUID, user: UUID, target: UUID, role: Role, expected: UUID): Member =
        ownerWrite(project, user) {
            val member = member(project, target)
                ?: throw ApiException(HttpStatusCode.NotFound, "MEMBER_NOT_FOUND", "협업자를 찾을 수 없어요.")
            checkVersion(member, expected)
            if (member.role == role.db) return@ownerWrite member
            val version = UUID.randomUUID()
            change("UPDATE project_members SET role=?, version=? WHERE project_id=? AND user_id=?", role.db, version, project, target)
            member.copy(role = role.db, version = version.toString())
        }

    suspend fun remove(project: UUID, user: UUID, target: UUID, expected: UUID) = ownerWrite(project, user) {
        val member = member(project, target) ?: return@ownerWrite
        checkVersion(member, expected)
        change("DELETE FROM project_members WHERE project_id=? AND user_id=?", project, target)
    }
}

internal class DailyInvitationLimit(val seconds: Long) : ApiException(
    HttpStatusCode.TooManyRequests, "COLLAB_LIMIT", "잠시 뒤 다시 시도해 주세요.",
)
