// 출처: doloop ce8fc6b src/main/kotlin/<doloop 패키지>/db/DatabaseFactory.kt (수정 복사)
// 수정: 환경 변수는 DATABASE_URL + DB_USER/DB_PASSWORD만, pgjdbc currentSchema·Flyway schemas = "dyh"(C13). dbQuery는 그대로
package dyh.db

import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.flywaydb.core.Flyway
import org.flywaydb.core.api.output.MigrateResult
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.Transaction
import org.jetbrains.exposed.sql.transactions.experimental.newSuspendedTransaction
import java.net.URI
import javax.sql.DataSource

data class DatabaseConfig(
    val jdbcUrl: String,
    val username: String,
    val password: String,
    val maximumPoolSize: Int = 10,
    val runMigrations: Boolean = true
)

object DatabaseFactory {
    /** 표는 전용 스키마에만 만든다. Supabase Data API 노출 스키마(`public`)에 표가 생기지 않게 한다(C13) */
    const val SCHEMA = "dyh"

    fun fromEnvOrNull(env: Map<String, String> = System.getenv()): DatabaseConfig? {
        val rawUrl = env["DATABASE_URL"]?.takeIf { it.isNotBlank() } ?: return null
        return parseUrlConfig(rawUrl, env)
    }

    private fun parseUrlConfig(rawUrl: String, env: Map<String, String>): DatabaseConfig {
        val fallbackUser = env["DB_USER"] ?: "postgres"
        val fallbackPass = env["DB_PASSWORD"] ?: ""

        if (rawUrl.startsWith("jdbc:postgresql://")) {
            return DatabaseConfig(
                jdbcUrl = rawUrl,
                username = fallbackUser,
                password = fallbackPass
            )
        }

        if (rawUrl.startsWith("postgres://") || rawUrl.startsWith("postgresql://")) {
            val normalized = if (rawUrl.startsWith("postgres://")) {
                "postgresql://" + rawUrl.removePrefix("postgres://")
            } else {
                rawUrl
            }
            val uri = URI(normalized)
            val userInfo = uri.userInfo?.split(":", limit = 2)
            val user = userInfo?.getOrNull(0)?.takeIf { it.isNotEmpty() } ?: fallbackUser
            val pass = userInfo?.getOrNull(1) ?: fallbackPass
            val portPart = if (uri.port != -1) ":${uri.port}" else ""
            val queryPart = uri.rawQuery?.let { "?$it" } ?: ""
            val jdbcUrl = "jdbc:postgresql://${uri.host}$portPart${uri.rawPath}$queryPart"
            return DatabaseConfig(
                jdbcUrl = jdbcUrl,
                username = user,
                password = pass
            )
        }

        throw IllegalArgumentException("지원하지 않는 DB URL 형식입니다.")
    }

    fun createDataSource(config: DatabaseConfig): HikariDataSource {
        val hikari = HikariConfig().apply {
            jdbcUrl = config.jdbcUrl
            username = config.username
            password = config.password
            driverClassName = "org.postgresql.Driver"
            maximumPoolSize = config.maximumPoolSize
            // Hikari `schema`(setSchema)는 autoCommit=false 연결에서 열린 트랜잭션 안의 SET이라 첫 롤백에 사라진다.
            // pgjdbc currentSchema는 접속 시작 파라미터(search_path)로 보내 트랜잭션과 무관하게 유지된다
            addDataSourceProperty("currentSchema", SCHEMA)
            isAutoCommit = false
            transactionIsolation = "TRANSACTION_READ_COMMITTED"
            validate()
        }
        return HikariDataSource(hikari)
    }

    fun migrate(dataSource: DataSource, locations: String = "classpath:db/migration"): MigrateResult {
        return Flyway.configure()
            .dataSource(dataSource)
            .schemas(SCHEMA)
            .locations(locations)
            .baselineOnMigrate(true)
            .baselineVersion("0")
            .load()
            .migrate()
    }

    fun connect(dataSource: DataSource): Database {
        return Database.connect(dataSource)
    }

    fun init(config: DatabaseConfig): Pair<HikariDataSource, Database> {
        val dataSource = createDataSource(config)
        if (config.runMigrations) {
            migrate(dataSource)
        }
        val db = connect(dataSource)
        return dataSource to db
    }

    suspend fun <T> dbQuery(db: Database? = null, block: suspend Transaction.() -> T): T =
        withContext(Dispatchers.IO) {
            newSuspendedTransaction(db = db) {
                currentCoroutineContext().ensureActive()
                val result = block()
                currentCoroutineContext().ensureActive()
                result
            }
        }
}
