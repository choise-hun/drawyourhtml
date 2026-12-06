package dyh.db

import java.sql.Connection
import java.sql.PreparedStatement
import java.sql.ResultSet
import org.jetbrains.exposed.sql.transactions.TransactionManager

internal fun <T> statement(sql: String, vararg args: Any?, execute: (PreparedStatement) -> T): T {
    val jdbc = TransactionManager.current().connection.connection as Connection
    return jdbc.prepareStatement(sql).use { stmt ->
        args.forEachIndexed { i, value -> stmt.setObject(i + 1, value) }
        execute(stmt)
    }
}

internal fun change(sql: String, vararg args: Any?) = statement(sql, *args) { it.executeUpdate() }

internal fun <T> first(sql: String, vararg args: Any?, read: (ResultSet) -> T): T? =
    statement(sql, *args) { stmt -> stmt.executeQuery().use { if (it.next()) read(it) else null } }
