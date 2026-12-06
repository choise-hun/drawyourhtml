// 출처: doloop ce8fc6b src/main/kotlin/<doloop 패키지>/auth/AuthPlugin.kt (수정 복사)
// 수정: Locales·ProfileService 제거, 검증기·DB 미설정은 401이 아닌 503(C16), JWT/PAT 분기(C9), AuthContext 저장
package dyh.auth

import dyh.api.ServiceUnavailableException
import dyh.api.UnauthorizedException
import dyh.user.UserService
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.util.*
import java.util.UUID

enum class AuthKind { JWT, PAT }

/** 인증을 통과한 요청의 주체. 소유자 ID는 여기서만 얻는다(불변식 7). */
data class AuthContext(
    val userId: UUID,
    val email: String,
    val displayName: String,
    val kind: AuthKind,
    val tokenId: UUID? = null,
    val isProjectPat: Boolean = false,
    val jwtExpiresAtEpochSecond: Long? = null
) {
    val projectTokenId: UUID? get() = tokenId.takeIf { isProjectPat }
}

val AuthContextKey = AttributeKey<AuthContext>("AuthContext")

class AuthPluginConfig {
    var jwtVerifier: SupabaseJwtVerifier? = null
    var userService: UserService? = null
    /** 협업 API는 초대가 실제 수락될 때 사용자 행을 같은 트랜잭션에서 만든다. */
    var persistJwtUser: Boolean = true
    var unavailableCode: String = "SERVER_MISCONFIGURED"

    /** PAT(`dyh_pat_…`)를 받을지. 기본은 JWT 전용(D6). F5-1에서 `true`는 `/api/v1/me`뿐 */
    var acceptPat: Boolean = false

    /** PAT만 받는다(JWT는 401). F6-3 `/mcp` 전용 — AI 쓰기(`source=ai`) 판정을 인증 종류에서 얻는다(F6-2 명세 §3.3) */
    var patOnly: Boolean = false
    var acceptProjectPat: Boolean = false
}

private const val PAT_NOT_ACCEPTED = "이 경로는 개인 액세스 토큰을 받지 않습니다."
private const val PAT_REQUIRED = "이 경로는 개인 액세스 토큰(dyh_pat_)만 받습니다."

/**
 * 라우트 그룹이 허용한 개인·프로젝트 PAT 접두어를 분류한다. 나머지 Bearer는 JWT 허용 경로에서 검증한다.
 */
val AuthPlugin = createRouteScopedPlugin(
    name = "AuthPlugin",
    createConfiguration = ::AuthPluginConfig
) {
    val verifier = pluginConfig.jwtVerifier
    val userService = pluginConfig.userService
    val patOnly = pluginConfig.patOnly
    val acceptPat = pluginConfig.acceptPat || patOnly
    val acceptProjectPat = pluginConfig.acceptProjectPat
    val persistJwtUser = pluginConfig.persistJwtUser
    val unavailableCode = pluginConfig.unavailableCode

    onCall { call ->
        if (call.request.httpMethod == HttpMethod.Options) {
            return@onCall
        }

        if (verifier == null || userService == null) {
            throw ServiceUnavailableException(code = unavailableCode)
        }

        val authHeader = call.request.headers[HttpHeaders.Authorization]
        val raw = parseBearer(authHeader)

        val projectPat = raw.startsWith(PatTokens.PROJECT_PREFIX)
        val context = if (projectPat || raw.startsWith(PatTokens.PREFIX)) {
            if (!acceptPat || (projectPat && !acceptProjectPat)) throw UnauthorizedException(PAT_NOT_ACCEPTED)
            userService.verifyPat(raw, projectPat)
        } else {
            if (patOnly) throw UnauthorizedException(PAT_REQUIRED)
            // JWKS HTTP 조회는 검증기 안에서 트랜잭션 밖에 일어난다(불변식 6).
            val user = verifier.verifyBearerHeader(authHeader)
            if (persistJwtUser) userService.ensureUser(user)
            else AuthContext(user.id, user.email, user.displayNameHint, AuthKind.JWT, jwtExpiresAtEpochSecond = user.expiresAtEpochSecond)
        }
        call.attributes.put(AuthContextKey, context)
    }
}

/** `SupabaseJwtVerifier.verifyBearerHeader`와 같은 문구로 헤더 형식만 검사한다(분기 전 원문이 필요). */
private fun parseBearer(authHeader: String?): String {
    if (authHeader.isNullOrBlank()) {
        throw UnauthorizedException("Authorization 헤더가 누락되었습니다.")
    }
    val prefix = "Bearer "
    if (!authHeader.startsWith(prefix, ignoreCase = true)) {
        throw UnauthorizedException("Bearer 토큰 형식이 아닙니다.")
    }
    val token = authHeader.substring(prefix.length).trim()
    if (token.isEmpty()) {
        throw UnauthorizedException("인증 토큰이 비어 있습니다.")
    }
    return token
}

fun ApplicationCall.requireAuth(): AuthContext =
    attributes.getOrNull(AuthContextKey)
        ?: throw UnauthorizedException("인증된 사용자 컨텍스트가 없습니다.")
