package dyh.db

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.CurrentTimestampWithTimeZone
import org.jetbrains.exposed.sql.javatime.timestampWithTimeZone

/** `dyh.users` (V1). id = Supabase JWT `sub`. 서버가 id를 만들지 않는다 */
object UsersTable : Table("users") {
    val id = uuid("id")
    val email = text("email").default("")
    val displayName = text("display_name").default("")
    val createdAt = timestampWithTimeZone("created_at").defaultExpression(CurrentTimestampWithTimeZone)

    override val primaryKey = PrimaryKey(id)
}

/** `dyh.personal_access_tokens` (V2). 원문은 저장하지 않고 SHA-256(`token_hash`)만 둔다(C10) */
object PersonalAccessTokensTable : Table("personal_access_tokens") {
    val id = uuid("id")
    val userId = uuid("user_id")
    val name = text("name").default("")
    val tokenHash = binary("token_hash")
    val tokenHint = text("token_hint")
    val scope = text("scope").default("mcp")
    val createdAt = timestampWithTimeZone("created_at").defaultExpression(CurrentTimestampWithTimeZone)
    val expiresAt = timestampWithTimeZone("expires_at").nullable()
    val lastUsedAt = timestampWithTimeZone("last_used_at").nullable()
    val revokedAt = timestampWithTimeZone("revoked_at").nullable()

    override val primaryKey = PrimaryKey(id)
}
