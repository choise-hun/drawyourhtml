package dyh.auth

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/**
 * 개인 액세스 토큰(PAT) 형식·해시(F5-1 명세 C10).
 *
 * 형식: `dyh_pat_` + base64url(무작위 32바이트, 패딩 없음 43자) = 51자.
 * 고엔트로피 무작위 값이라 느린 해시 없이 SHA-256 32바이트만 저장한다. 원문은 저장·로그·응답에 남기지 않는다.
 */
object PatTokens {
    const val PREFIX = "dyh_pat_"
    const val PROJECT_PREFIX = "dyh_ppat_"
    private const val RANDOM_BYTES = 32
    private const val BODY_LENGTH = 43
    private val BODY_REGEX = Regex("^[A-Za-z0-9_-]{$BODY_LENGTH}$")
    private val random = SecureRandom()
    private val encoder = Base64.getUrlEncoder().withoutPadding()

    /** 새 토큰 원문과 그 SHA-256 해시. 원문은 발급 응답에서 한 번만 보여 준다(발급 API는 F5-4). */
    fun generate(): Pair<String, ByteArray> = generateWithPrefix(PREFIX)

    fun generateProject(): Pair<String, ByteArray> = generateWithPrefix(PROJECT_PREFIX)

    private fun generateWithPrefix(prefix: String): Pair<String, ByteArray> {
        val bytes = ByteArray(RANDOM_BYTES).also { random.nextBytes(it) }
        val raw = prefix + encoder.encodeToString(bytes)
        return raw to hash(raw)
    }

    fun hash(raw: String): ByteArray =
        MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))

    const val ACCOUNT_SCOPE = "mcp"
    const val PROJECT_SCOPE = "mcp_project"

    fun isWellFormed(raw: String): Boolean = matches(raw, PREFIX)
    fun isWellFormedProject(raw: String): Boolean = matches(raw, PROJECT_PREFIX)

    private fun matches(raw: String, prefix: String): Boolean =
        raw.length == prefix.length + BODY_LENGTH &&
            raw.startsWith(prefix) &&
            BODY_REGEX.matches(raw.substring(prefix.length))
}
