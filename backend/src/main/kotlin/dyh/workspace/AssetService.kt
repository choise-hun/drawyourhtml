package dyh.workspace

import dyh.api.InvalidInputException
import dyh.api.NotFoundException
import dyh.api.ServiceUnavailableException
import dyh.api.UnsupportedMediaType
import dyh.db.DatabaseFactory.dbQuery
import dyh.db.ProjectAssetsTable
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.and
import org.jetbrains.exposed.sql.insertIgnore
import org.jetbrains.exposed.sql.selectAll
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.time.Clock
import java.util.UUID

/**
 * 프로젝트 이미지 자산(W2·W3·W16·W17). 형식 판별·SHA-256은 트랜잭션 밖, 역할·존재·상한은 한 `dbQuery` 안.
 */
class AssetService(
    private val db: Database?,
    private val clock: Clock = Clock.systemUTC(),
    private val limitsOf: (Plan) -> PlanLimits = PlanLimits::of
) {
    companion object {
        const val MAX_ASSET_BYTES: Long = 16L * 1024 * 1024
        const val ASSET_NOT_FOUND = "이미지를 찾을 수 없습니다."
        val MIMES = setOf("image/webp", "image/png", "image/svg+xml")
        private val PNG_SIG = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

        /** `Content-Type`(매개변수 제외)과 내용 시그니처가 같은 형식일 때만 그 MIME. 아니면 415 */
        fun detect(contentType: String?, bytes: ByteArray): String {
            val mime = contentType?.substringBefore(';')?.trim()?.lowercase()
            if (mime == null || mime !in MIMES) throw UnsupportedMediaType()
            val ok = when (mime) {
                "image/png" -> bytes.size >= 8 && bytes.copyOfRange(0, 8).contentEquals(PNG_SIG)
                "image/webp" -> bytes.size >= 12 && ascii(bytes, 0, 4) == "RIFF" && ascii(bytes, 8, 12) == "WEBP"
                else -> isSvg(bytes)
            }
            if (!ok) throw UnsupportedMediaType()
            return mime
        }

        private fun ascii(b: ByteArray, from: Int, to: Int) = String(b, from, to - from, Charsets.ISO_8859_1)

        /** UTF-8이고 BOM·공백·`<?xml …?>`·주석 뒤 첫 요소가 `<svg` */
        private fun isSvg(bytes: ByteArray): Boolean {
            val text = try {
                Charsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes)).toString()
            } catch (_: CharacterCodingException) {
                return false
            }
            var i = if (text.startsWith('﻿')) 1 else 0
            while (true) {
                while (i < text.length && text[i].isWhitespace()) i++
                when {
                    text.startsWith("<?xml", i) -> i = text.indexOf("?>", i).takeIf { it >= 0 }?.plus(2) ?: return false
                    text.startsWith("<!--", i) -> i = text.indexOf("-->", i + 4).takeIf { it >= 0 }?.plus(3) ?: return false
                    else -> break
                }
            }
            if (!text.startsWith("<svg", i)) return false
            val next = text.getOrNull(i + 4) ?: return false
            return next.isWhitespace() || next == '>' || next == '/'
        }

        fun sha256Hex(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    }

    private fun database(): Database = db ?: throw ServiceUnavailableException()

    /** R10: 프로젝트에 없는 해시(요청 순서 유지) */
    suspend fun missing(userId: UUID, projectId: UUID, hashes: List<String>): List<String> = dbQuery(database()) {
        requireWriter(projectId, userId)
        missingAssets(projectId, hashes)
    }

    /** R11. `true` = 새로 저장(201), `false` = 이미 있음(200) */
    suspend fun put(userId: UUID, projectId: UUID, hash: String, contentType: String?, bytes: ByteArray): Boolean {
        val mime = detect(contentType, bytes)
        if (sha256Hex(bytes) != hash) {
            throw InvalidInputException("이미지 내용이 주소와 다릅니다.", code = "ASSET_HASH_MISMATCH")
        }
        val now = ts(clock.nowMicros())
        return dbQuery(database()) {
            lockProject(projectId)
            requireWriter(projectId, userId)
            if (missingAssets(projectId, listOf(hash)).isEmpty()) return@dbQuery false
            quotaCheck(projectId, bytes.size.toLong(), limitsOf)
            ProjectAssetsTable.insertIgnore {
                it[ProjectAssetsTable.projectId] = projectId
                it[sha256] = hash
                it[ProjectAssetsTable.mime] = mime
                it[sizeBytes] = bytes.size
                it[ProjectAssetsTable.bytes] = bytes
                it[createdBy] = userId
                it[createdAt] = now
            }.insertedCount == 1
        }
    }

    /** R12: (mime, bytes) */
    suspend fun get(userId: UUID, projectId: UUID, hash: String): Pair<String, ByteArray> = dbQuery(database()) {
        requireMember(projectId, userId)
        val row = ProjectAssetsTable.selectAll()
            .where { (ProjectAssetsTable.projectId eq projectId) and (ProjectAssetsTable.sha256 eq hash) }
            .singleOrNull() ?: throw NotFoundException(ASSET_NOT_FOUND)
        row[ProjectAssetsTable.mime] to row[ProjectAssetsTable.bytes]
    }
}
