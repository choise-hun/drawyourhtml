package dyh.api

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.utils.io.*
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.ByteArrayOutputStream

const val FORMAT_MESSAGE = "요청 형식이 올바르지 않습니다."

private const val CHUNK = 64 * 1024

/** 재귀 파서가 스택을 넘기지 않게 하는 중첩 상한. 정상 본문은 10단계 안팎이다 */
private const val MAX_JSON_DEPTH = 64

/** 문자열 밖의 `[`·`{` 중첩 깊이가 [max] 이하인지. 파싱 전 바이트만 한 번 훑는다 */
internal fun withinDepth(bytes: ByteArray, max: Int): Boolean {
    var depth = 0
    var inString = false
    var escaped = false
    for (b in bytes) {
        val c = b.toInt().toChar()
        if (inString) {
            when {
                escaped -> escaped = false
                c == '\\' -> escaped = true
                c == '"' -> inString = false
            }
            continue
        }
        when (c) {
            '"' -> inString = true
            '[', '{' -> if (++depth > max) return false
            ']', '}' -> depth--
        }
    }
    return true
}

fun payloadTooLarge(limit: Long) = PayloadTooLarge(
    code = "PAYLOAD_TOO_LARGE",
    message = "요청 본문이 너무 큽니다.",
    detail = buildJsonObject { put("limitBytes", limit) }
)

/**
 * 본문을 상한까지만 읽는다(W5). Ktor는 기본 본문 상한이 없어 그대로 읽으면 메모리가 고갈될 수 있다.
 * `Content-Length`가 상한을 넘으면 읽기 전에, 길이가 없거나(청크) 거짓이면 상한+1바이트에서 멈추고 413.
 */
suspend fun ApplicationCall.receiveBytesLimited(limit: Long): ByteArray {
    val declared = request.headers[HttpHeaders.ContentLength]?.toLongOrNull()
    if (declared != null && declared > limit) throw payloadTooLarge(limit)
    val channel = receiveChannel()
    val out = ByteArrayOutputStream(minOf(declared ?: CHUNK.toLong(), limit).toInt().coerceAtLeast(0))
    val buf = ByteArray(CHUNK)
    var total = 0L
    while (true) {
        val n = channel.readAvailable(buf, 0, buf.size)
        if (n == -1) break
        total += n
        if (total > limit) throw payloadTooLarge(limit)
        out.write(buf, 0, n)
    }
    return out.toByteArray()
}

/** 상한 안의 JSON 객체. 깨진 JSON·객체 아님은 400 `INVALID_INPUT`(형식). 파싱은 호출한 곳(트랜잭션 밖)에서 끝난다 */
suspend fun ApplicationCall.receiveJsonLimited(limit: Long): JsonObject {
    val bytes = receiveBytesLimited(limit)
    if (!withinDepth(bytes, MAX_JSON_DEPTH)) throw InvalidInputException(FORMAT_MESSAGE)
    val element = try {
        Json.parseToJsonElement(bytes.toString(Charsets.UTF_8))
    } catch (_: SerializationException) {
        throw InvalidInputException(FORMAT_MESSAGE)
    } catch (_: IllegalArgumentException) {
        throw InvalidInputException(FORMAT_MESSAGE)
    }
    return element as? JsonObject ?: throw InvalidInputException(FORMAT_MESSAGE)
}
