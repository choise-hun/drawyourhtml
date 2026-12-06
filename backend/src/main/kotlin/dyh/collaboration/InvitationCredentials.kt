package dyh.collaboration

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.future.await
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.MessageDigest
import java.time.Duration
import java.time.OffsetDateTime
import java.util.Base64
import java.util.Locale
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

private val uuidPattern = Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
private val localPart = Regex("[a-z0-9!#\$%&'*+/=?^_`{|}~-]+(?:\\.[a-z0-9!#\$%&'*+/=?^_`{|}~-]+)*")
private val domainLabel = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
private val macPattern = Regex("[A-Za-z0-9_-]{43}")

internal fun collaborationUuid(value: String?): UUID? = value?.takeIf(uuidPattern::matches)?.let(UUID::fromString)

internal fun normalizeEmail(raw: String): String? {
    if (raw.any(Char::isISOControl)) return null
    val address = raw.trim(' ')
    if (address.length > 254 || address.any { it.code !in 33..126 }) return null
    val parts = address.lowercase(Locale.ROOT).split('@')
    if (parts.size != 2 || parts[0].length > 64 || !localPart.matches(parts[0])) return null
    val labels = parts[1].split('.')
    return parts.joinToString("@").takeIf { labels.all(domainLabel::matches) }
}

internal fun JsonObject.text(name: String): String? =
    (get(name) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

class InvitationKeys(val currentId: String, keys: Map<String, ByteArray>) {
    private val keys = keys.mapValues { (_, bytes) -> SecretKeySpec(bytes, "HmacSHA256") }
    private val encoder = Base64.getUrlEncoder().withoutPadding()

    init {
        require(currentId in keys && keys.keys.all { it.matches(Regex("[A-Za-z0-9_-]{1,64}")) })
        require(keys.values.all { it.size >= 32 })
    }

    internal fun token(id: UUID, keyId: String): String? =
        signature(id, keyId)?.let { "$id.${encoder.encodeToString(it)}" }

    internal fun verify(id: UUID, keyId: String, token: String): Boolean {
        val encoded = token.substringAfter('.', "")
        if (!macPattern.matches(encoded)) return false
        val supplied = Base64.getUrlDecoder().decode(encoded)
        val expected = signature(id, keyId) ?: return false
        return MessageDigest.isEqual(expected, supplied) && encoder.encodeToString(supplied) == encoded
    }

    private fun signature(id: UUID, keyId: String): ByteArray? {
        val key = keys[keyId] ?: return null
        return Mac.getInstance("HmacSHA256").apply { init(key) }
            .doFinal("dyh.collaboration.invite.v1:$id".toByteArray(Charsets.UTF_8))
    }
}

fun interface VerifiedInvitationEmail {
    suspend fun lookup(userId: UUID, authorization: String): String?
}

class CollaborationConfig(
    val keys: InvitationKeys,
    val verifiedEmail: VerifiedInvitationEmail,
) {
    companion object {
        fun fromEnvOrNull(issuer: String?, env: Map<String, String> = System.getenv()): CollaborationConfig? {
            if (env["COLLAB_ENABLED"] != "true" || issuer == null) return null
            if (httpsOrigin(env["COLLAB_PUBLIC_ORIGIN"]) == null) return null
            val apiKey = env["SUPABASE_PUBLIC_API_KEY"]?.takeIf { it.isNotBlank() } ?: return null
            val endpoint = httpsOrigin(issuer.removeSuffix("/auth/v1"))?.resolve("/auth/v1/user") ?: return null
            val keys = try {
                val settings = Json.parseToJsonElement(env["COLLAB_INVITE_KEYS"] ?: return null) as? JsonObject ?: return null
                val current = settings.text("current") ?: return null
                val keyMap = settings["keys"] as? JsonObject ?: return null
                InvitationKeys(current, keyMap.keys.associateWith {
                    Base64.getUrlDecoder().decode(keyMap.text(it) ?: return null)
                })
            } catch (_: IllegalArgumentException) {
                return null
            }
            return CollaborationConfig(keys, SupabaseInvitationEmail(endpoint, apiKey))
        }
    }
}

internal fun httpsOrigin(value: String?): URI? {
    val uri = value?.let { runCatching { URI(it) }.getOrNull() } ?: return null
    return uri.takeIf {
        it.scheme == "https" && it.host != null && it.rawUserInfo == null &&
            it.rawPath.isEmpty() && it.rawQuery == null && it.rawFragment == null
    }
}

private class SupabaseInvitationEmail(private val endpoint: URI, private val apiKey: String) : VerifiedInvitationEmail {
    private val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build()

    override suspend fun lookup(userId: UUID, authorization: String): String? {
        val response = try {
            val request = HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(5))
                .header("Authorization", authorization)
                .header("apikey", apiKey)
                .header("Accept", "application/json")
                .GET().build()
            withTimeoutOrNull(5000) {
                client.sendAsync(request, HttpResponse.BodyHandlers.ofString()).await()
            } ?: throw collaborationUnavailable()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            throw collaborationUnavailable()
        }
        when (response.statusCode()) {
            400, 401, 403, 404 -> return null
            200 -> Unit
            else -> throw collaborationUnavailable()
        }
        val body = try {
            Json.parseToJsonElement(response.body()) as? JsonObject ?: throw collaborationUnavailable()
        } catch (_: SerializationException) {
            throw collaborationUnavailable()
        }
        if (collaborationUuid(body.text("id")) != userId) return null
        val confirmedAt = body.text("email_confirmed_at") ?: return null
        if (runCatching { OffsetDateTime.parse(confirmedAt) }.isFailure) return null
        return body.text("email")
    }
}
