// 출처: doloop ce8fc6b src/test/kotlin/<doloop 패키지>/support/ApiTestSupport.kt (부분 복사)
// 수정: TestJwt(46-139)에 iss·aud·alg·kid·nbf·is_anonymous·서명 키 변형 인자와 RSA 키 추가,
// configureApiTestApp(298-331) 축소, assertStandardError(333-358)를 C8 모양으로 재작성, TestDb·TestPat·MutableClock 신규
package dyh.support

import dyh.auth.PatTokens
import dyh.auth.StaticJwksProvider
import dyh.auth.SupabaseAuthConfig
import dyh.db.DatabaseConfig
import dyh.db.DatabaseFactory
import dyh.db.PersonalAccessTokensTable
import dyh.db.PostgresTestContainer
import dyh.db.UsersTable
import dyh.module
import io.ktor.server.testing.*
import kotlinx.serialization.json.*
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.deleteAll
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.selectAll
import org.jetbrains.exposed.sql.transactions.transaction
import java.math.BigInteger
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.interfaces.RSAPublicKey
import java.security.spec.ECGenParameterSpec
import java.time.Clock
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.Base64
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertTrue

object TestJwt {
    private const val TEST_SUPABASE_URL = "https://testproj.supabase.co"
    const val TEST_ISSUER = "$TEST_SUPABASE_URL/auth/v1"
    const val TEST_AUDIENCE = "authenticated"
    const val EC_KID = "test-ec-key-1"
    const val RSA_KID = "test-rsa-key-1"

    val FIXED_NOW: Instant = Instant.parse("2026-10-30T12:00:00Z")
    val TEST_CLOCK: Clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC)
    private val urlEncoder = Base64.getUrlEncoder().withoutPadding()

    private val ecKeyPair: KeyPair = KeyPairGenerator.getInstance("EC").apply {
        initialize(ECGenParameterSpec("secp256r1"))
    }.generateKeyPair()

    /** JWKS에 없는 키(위조 서명용) */
    val wrongEcKeyPair: KeyPair = KeyPairGenerator.getInstance("EC").apply {
        initialize(ECGenParameterSpec("secp256r1"))
    }.generateKeyPair()

    private val rsaKeyPair: KeyPair = KeyPairGenerator.getInstance("RSA").apply {
        initialize(2048)
    }.generateKeyPair()

    val jwksJson: String
    val authConfig: SupabaseAuthConfig

    init {
        val ecPub = ecKeyPair.public as ECPublicKey
        val rsaPub = rsaKeyPair.public as RSAPublicKey
        jwksJson = buildJsonObject {
            putJsonArray("keys") {
                addJsonObject {
                    put("kty", "EC")
                    put("crv", "P-256")
                    put("alg", "ES256")
                    put("use", "sig")
                    put("kid", EC_KID)
                    put("x", urlEncoder.encodeToString(toFixedUnsignedBytes(ecPub.w.affineX, 32)))
                    put("y", urlEncoder.encodeToString(toFixedUnsignedBytes(ecPub.w.affineY, 32)))
                }
                addJsonObject {
                    put("kty", "RSA")
                    put("alg", "RS256")
                    put("use", "sig")
                    put("kid", RSA_KID)
                    put("n", urlEncoder.encodeToString(toUnsignedBytes(rsaPub.modulus)))
                    put("e", urlEncoder.encodeToString(toUnsignedBytes(rsaPub.publicExponent)))
                }
            }
        }.toString()

        val jwksProvider = StaticJwksProvider.fromJwksJson(jwksJson)
        authConfig = SupabaseAuthConfig(
            issuer = TEST_ISSUER,
            audience = TEST_AUDIENCE,
            jwksProvider = jwksProvider,
            clock = TEST_CLOCK
        )
    }

    private fun toUnsignedBytes(bigInt: BigInteger): ByteArray {
        val bytes = bigInt.toByteArray()
        return if (bytes.size > 1 && bytes[0] == 0.toByte()) {
            bytes.copyOfRange(1, bytes.size)
        } else {
            bytes
        }
    }

    private fun toFixedUnsignedBytes(bigInt: BigInteger, length: Int): ByteArray {
        val unsigned = toUnsignedBytes(bigInt)
        return when {
            unsigned.size == length -> unsigned
            unsigned.size > length -> unsigned.copyOfRange(unsigned.size - length, unsigned.size)
            else -> ByteArray(length).also {
                System.arraycopy(unsigned, 0, it, length - unsigned.size, unsigned.size)
            }
        }
    }

    /**
     * 테스트 토큰. 기본값은 유효한 ES256 토큰이고, 인자 하나만 바꿔 각 검증 실패를 만든다.
     * `alg`가 ES256이 아니어도 서명은 EC 키로 한다(검증기가 alg 단계에서 거부해야 한다).
     */
    fun token(
        sub: String,
        email: String = "player@example.com",
        exp: Long = FIXED_NOW.epochSecond + 3600,
        nbf: Long? = null,
        iss: String = TEST_ISSUER,
        aud: String = TEST_AUDIENCE,
        alg: String = "ES256",
        kid: String = EC_KID,
        isAnonymous: Boolean? = null,
        fullName: String? = null,
        privateKey: PrivateKey = ecKeyPair.private
    ): String {
        val headerJson = buildJsonObject {
            put("alg", alg)
            put("typ", "JWT")
            put("kid", kid)
        }.toString()

        val payloadJson = buildJsonObject {
            put("iss", iss)
            put("aud", aud)
            put("sub", sub)
            put("email", email)
            put("exp", exp)
            if (nbf != null) put("nbf", nbf)
            if (isAnonymous != null) put("is_anonymous", isAnonymous)
            if (fullName != null) putJsonObject("user_metadata") { put("full_name", fullName) }
        }.toString()

        val headerB64 = urlEncoder.encodeToString(headerJson.toByteArray(Charsets.UTF_8))
        val payloadB64 = urlEncoder.encodeToString(payloadJson.toByteArray(Charsets.UTF_8))
        val signingInput = "$headerB64.$payloadB64".toByteArray(Charsets.US_ASCII)

        val signatureBytes = Signature.getInstance("SHA256withECDSAinP1363Format").run {
            initSign(privateKey)
            update(signingInput)
            sign()
        }

        val sigB64 = urlEncoder.encodeToString(signatureBytes)
        return "$headerB64.$payloadB64.$sigB64"
    }

    /** 헤더·페이로드 JSON 원문을 그대로 EC 키로 서명한다(비원시 클레임 같은 비정상 모양을 만들 때) */
    fun rawToken(headerJson: String, payloadJson: String): String {
        val headerB64 = urlEncoder.encodeToString(headerJson.toByteArray(Charsets.UTF_8))
        val payloadB64 = urlEncoder.encodeToString(payloadJson.toByteArray(Charsets.UTF_8))
        val signingInput = "$headerB64.$payloadB64".toByteArray(Charsets.US_ASCII)
        val sig = Signature.getInstance("SHA256withECDSAinP1363Format").run {
            initSign(ecKeyPair.private)
            update(signingInput)
            sign()
        }
        return "$headerB64.$payloadB64.${urlEncoder.encodeToString(sig)}"
    }

    fun token(sub: UUID, email: String = "player@example.com", fullName: String? = null): String =
        token(sub = sub.toString(), email = email, fullName = fullName)
}

/** 한 JVM에서 컨테이너 DB 하나를 마이그레이션해 공유한다. 테스트마다 [reset]으로 비운다 */
object TestDb {
    val config: DatabaseConfig by lazy { PostgresTestContainer.getConfig() }
    val database: Database by lazy { DatabaseFactory.init(config).second }

    fun reset() {
        transaction(database) {
            PersonalAccessTokensTable.deleteAll()
            UsersTable.deleteAll()
        }
    }

    fun userCount(): Long = transaction(database) { UsersTable.selectAll().count() }

    fun insertUser(id: UUID, email: String = "", displayName: String = "") {
        transaction(database) {
            UsersTable.insert {
                it[UsersTable.id] = id
                it[UsersTable.email] = email
                it[UsersTable.displayName] = displayName
            }
        }
    }
}

object TestPat {
    /** 사용자 행이 있어야 한다. 원문을 돌려준다(DB에는 해시만) */
    fun insert(
        userId: UUID,
        revokedAt: Instant? = null,
        expiresAt: Instant? = null
    ): String {
        val (raw, hash) = PatTokens.generate()
        transaction(TestDb.database) {
            PersonalAccessTokensTable.insert {
                it[id] = UUID.randomUUID()
                it[PersonalAccessTokensTable.userId] = userId
                it[tokenHash] = hash
                it[tokenHint] = raw.substring(PatTokens.PREFIX.length, PatTokens.PREFIX.length + 4)
                it[PersonalAccessTokensTable.revokedAt] = revokedAt?.let { t -> OffsetDateTime.ofInstant(t, ZoneOffset.UTC) }
                it[PersonalAccessTokensTable.expiresAt] = expiresAt?.let { t -> OffsetDateTime.ofInstant(t, ZoneOffset.UTC) }
            }
        }
        return raw
    }

    fun lastUsedAt(raw: String): Instant? = transaction(TestDb.database) {
        PersonalAccessTokensTable.selectAll()
            .where { PersonalAccessTokensTable.tokenHash eq PatTokens.hash(raw) }
            .single()[PersonalAccessTokensTable.lastUsedAt]
            ?.toInstant()
    }
}

/** 테스트 안에서 시각을 옮길 수 있는 시계 */
class MutableClock(var now: Instant = TestJwt.FIXED_NOW) : Clock() {
    override fun getZone(): ZoneId = ZoneOffset.UTC
    override fun withZone(zone: ZoneId?): Clock = this
    override fun instant(): Instant = now
}

const val TEST_ORIGIN = "http://localhost:3000"

fun ApplicationTestBuilder.configureApiTestApp(
    dbConfig: DatabaseConfig? = TestDb.config,
    authConfig: SupabaseAuthConfig? = TestJwt.authConfig,
    clock: Clock = TestJwt.TEST_CLOCK
) {
    application {
        module(
            dbConfig = dbConfig?.copy(runMigrations = false, maximumPoolSize = 3),
            authConfig = authConfig,
            allowedOrigins = listOf(TEST_ORIGIN),
            appEnv = "test",
            clock = clock
        )
    }
}

/** C8: 최상위 키는 `error` 하나, 그 아래는 정확히 code·message·detail(없으면 null) */
fun assertStandardError(bodyText: String, expectedCode: String): JsonObject {
    val root = Json.parseToJsonElement(bodyText).jsonObject
    assertEquals(setOf("error"), root.keys, "에러 응답 최상위 키는 error 하나여야 한다: $bodyText")
    val error = root.getValue("error").jsonObject
    assertEquals(setOf("code", "message", "detail"), error.keys, "error 하위 키는 code·message·detail: $bodyText")
    assertEquals(expectedCode, error.getValue("code").jsonPrimitive.content)
    assertTrue(error.getValue("message").jsonPrimitive.content.isNotBlank())
    val detail = error.getValue("detail")
    assertTrue(detail is JsonNull || detail is JsonObject, "detail은 null 또는 객체")
    return error
}
