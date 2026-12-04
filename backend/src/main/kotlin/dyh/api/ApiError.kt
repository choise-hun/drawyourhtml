// 출처: doloop ce8fc6b src/main/kotlin/<doloop 패키지>/api/ApiError.kt (수정 복사)
// 수정: 평평한 DTO → `{ "error": { "code", "message", "detail" } }`(불변식 8, F5-1 명세 C8), source·retryAfter 제거,
// ServiceUnavailable(SERVER_MISCONFIGURED) 추가. F5-2: InvalidInput detail, Forbidden·Conflict·PayloadTooLarge·UnsupportedMediaType 추가
package dyh.api

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/**
 * 공통 에러 본문. `detail`은 항상 직렬화한다(값이 없으면 `null`) — AI 클라이언트가 고정 키로 읽는다(D3).
 */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class ErrorBody(
    val code: String,
    val message: String,
    @EncodeDefault(EncodeDefault.Mode.ALWAYS)
    val detail: JsonObject? = null
)

@Serializable
data class ErrorEnvelope(val error: ErrorBody)

open class ApiException(
    val status: HttpStatusCode,
    val code: String,
    override val message: String,
    val detail: JsonObject? = null
) : RuntimeException(message)

class UnauthorizedException(
    message: String = "유효한 인증 토큰이 필요합니다.",
    code: String = "UNAUTHORIZED"
) : ApiException(HttpStatusCode.Unauthorized, code, message)

class InvalidInputException(
    message: String,
    code: String = "INVALID_INPUT",
    detail: JsonObject? = null
) : ApiException(HttpStatusCode.BadRequest, code, message, detail)

class NotFoundException(
    message: String = "요청한 리소스를 찾을 수 없습니다.",
    code: String = "NOT_FOUND"
) : ApiException(HttpStatusCode.NotFound, code, message)

/** 멤버이지만 역할이 모자라다(READ_ONLY·OWNER_ONLY). 비멤버는 403이 아니라 404(불변식 7) */
class Forbidden(code: String, message: String) : ApiException(HttpStatusCode.Forbidden, code, message)

class Conflict(code: String, message: String, detail: JsonObject? = null) :
    ApiException(HttpStatusCode.Conflict, code, message, detail)

class PayloadTooLarge(code: String, message: String, detail: JsonObject) :
    ApiException(HttpStatusCode.PayloadTooLarge, code, message, detail)

class UnsupportedMediaType :
    ApiException(HttpStatusCode.UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE", "WebP·PNG·SVG 이미지만 올릴 수 있습니다.")

/** 검증기·DB 같은 서버 설정이 빠진 경우. 인증 실패(401)로 오인하지 않게 503으로 구분한다(C16). */
class ServiceUnavailableException(
    message: String = "서버 설정이 완료되지 않았습니다.",
    code: String = "SERVER_MISCONFIGURED"
) : ApiException(HttpStatusCode.ServiceUnavailable, code, message)

suspend fun ApplicationCall.respondApiError(
    status: HttpStatusCode,
    code: String,
    message: String,
    detail: JsonObject? = null
) {
    response.headers.append(HttpHeaders.CacheControl, "no-store")
    respond(status, ErrorEnvelope(ErrorBody(code = code, message = message, detail = detail)))
}
