package dyh.collaboration

import dyh.db.DatabaseFactory.dbQuery
import dyh.db.change
import dyh.db.first
import dyh.workspace.nowMicros
import dyh.workspace.ts
import kotlinx.coroutines.withTimeoutOrNull
import org.jetbrains.exposed.sql.Database
import java.time.Clock
import java.time.Duration
import java.time.OffsetDateTime
import java.util.UUID

enum class InvitationMailResult { SENT, RETRY, FAILED }

data class InvitationMail(
    val invitationId: UUID,
    val email: String,
    val link: String,
)

interface InvitationMailSender {
    val idempotencyWindow: Duration

    /** Transient transport failures and 429/5xx return RETRY. The provider key is invitationId. */
    suspend fun send(mail: InvitationMail): InvitationMailResult
}

private data class MailLease(
    val id: UUID,
    val leaseId: UUID,
    val address: String,
    val keyId: String,
    val attempt: Int,
    val firstAttemptAt: OffsetDateTime,
)

class InvitationMailWorker(
    private val db: Database,
    private val keys: InvitationKeys,
    publicOrigin: String,
    private val sender: InvitationMailSender,
    private val clock: Clock = Clock.systemUTC(),
) {
    private val origin = requireNotNull(httpsOrigin(publicOrigin))
    private val retryWindow = minOf(Duration.ofHours(24), sender.idempotencyWindow)
    private val sendTimeout = Duration.ofSeconds(10)
    private val retryDelays = listOf(10L, 60L, 300L, 1800L)

    init {
        require(retryWindow > sendTimeout)
    }

    /** 외부 스케줄러가 1분마다 호출할 배치. 외부 I/O를 기다리는 동안 DB 연결을 점유하지 않는다. */
    suspend fun runBatch() {
        cleanup()
        repeat(20) {
            val lease = acquire() ?: return
            val token = keys.token(lease.id, lease.keyId)
            if (token == null) {
                finish(lease, InvitationMailResult.FAILED)
                return@repeat
            }
            if (!stillSendable(lease)) return@repeat
            val result = withTimeoutOrNull(sendTimeout.toMillis()) {
                sender.send(InvitationMail(lease.id, lease.address, "$origin/#invite=$token"))
            } ?: InvitationMailResult.RETRY
            finish(lease, result)
        }
    }

    private suspend fun cleanup() = dbQuery(db) {
        val now = ts(clock.nowMicros())
        change("DELETE FROM collaboration_invite_daily WHERE day_utc<=?", now.toLocalDate().minusDays(2))
        change(
            "DELETE FROM project_invitations WHERE coalesce(accepted_at, revoked_at, expires_at)<=?",
            now.minusDays(30),
        )
    }

    private suspend fun acquire(): MailLease? = dbQuery(db) {
        val now = ts(clock.nowMicros())
        change(
            """UPDATE project_invitation_mail m SET status='cancelled', lease_id=NULL, lease_until=NULL
                FROM project_invitations i WHERE i.id=m.invitation_id AND m.status IN ('queued','sending')
                AND (i.accepted_at IS NOT NULL OR i.revoked_at IS NOT NULL OR i.expires_at<=?)""",
            now,
        )
        change(
            """UPDATE project_invitation_mail SET status='failed', lease_id=NULL, lease_until=NULL
                WHERE (status='queued' OR (status='sending' AND lease_until<=?))
                AND (attempt_count>=5 OR first_attempt_at<?)""",
            now, now.minus(retryWindow).plus(sendTimeout),
        )
        val leaseId = UUID.randomUUID()
        first(
            """WITH candidate AS (
                SELECT m.invitation_id, i.email_normalized, i.key_id
                FROM project_invitation_mail m JOIN project_invitations i ON i.id=m.invitation_id
                WHERE ((m.status='queued' AND m.next_attempt_at<=?) OR (m.status='sending' AND m.lease_until<=?))
                    AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>?
                ORDER BY m.next_attempt_at, m.invitation_id
                LIMIT 1 FOR UPDATE OF m SKIP LOCKED
            )
            UPDATE project_invitation_mail m SET status='sending', attempt_count=m.attempt_count+1,
                lease_id=?, lease_until=?, first_attempt_at=coalesce(m.first_attempt_at, ?)
            FROM candidate c WHERE m.invitation_id=c.invitation_id
            RETURNING m.invitation_id, c.email_normalized, c.key_id, m.attempt_count, m.first_attempt_at""",
            now, now, now, leaseId, now.plusSeconds(30), now,
        ) {
            MailLease(it.getObject(1, UUID::class.java), leaseId, it.getString(2), it.getString(3),
                it.getInt(4), it.getObject(5, OffsetDateTime::class.java))
        }
    }

    private suspend fun stillSendable(lease: MailLease): Boolean = dbQuery(db) {
        val now = ts(clock.nowMicros())
        if (now.plus(sendTimeout).isAfter(lease.firstAttemptAt.plus(retryWindow))) return@dbQuery false
        first(
            """SELECT 1 FROM project_invitation_mail m JOIN project_invitations i ON i.id=m.invitation_id
                WHERE m.invitation_id=? AND m.lease_id=? AND m.lease_until>?
                AND i.revoked_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>?""",
            lease.id, lease.leaseId, now.plus(sendTimeout), now,
        ) { true } == true
    }

    private suspend fun finish(lease: MailLease, result: InvitationMailResult) = dbQuery(db) {
        val now = ts(clock.nowMicros())
        val next = retryDelays.getOrNull(lease.attempt - 1)?.let(now::plusSeconds)
        val retry = result == InvitationMailResult.RETRY && next != null &&
            !next.plus(sendTimeout).isAfter(lease.firstAttemptAt.plus(retryWindow))
        val status = when {
            result == InvitationMailResult.SENT -> "sent"
            retry -> "queued"
            else -> "failed"
        }
        change(
            """UPDATE project_invitation_mail m
                SET status=CASE WHEN i.revoked_at IS NOT NULL OR i.accepted_at IS NOT NULL OR i.expires_at<=?
                    THEN 'cancelled' ELSE ? END,
                    next_attempt_at=?, lease_id=NULL, lease_until=NULL
                FROM project_invitations i
                WHERE i.id=m.invitation_id AND m.invitation_id=? AND m.lease_id=? AND m.lease_until>?""",
            now, status, if (retry) next else now, lease.id, lease.leaseId, now,
        )
    }
}
