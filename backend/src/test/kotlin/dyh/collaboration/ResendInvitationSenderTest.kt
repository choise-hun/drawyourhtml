package dyh.collaboration

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import java.io.IOException
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.ByteBuffer
import java.time.Duration
import java.util.UUID
import java.util.concurrent.Flow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class ResendInvitationSenderTest {
    private val mail = InvitationMail(UUID.randomUUID(), "recipient+tag@example.org", "https://app.example.org/#invite=test")

    @Test
    fun providerContractAndRetries() = runBlocking {
        val requests = mutableListOf<HttpRequest>()
        var status = 0
        val sender = ResendInvitationSender("test", "invite@example.org") {
            requests.add(it)
            if (status == 0) throw IOException()
            status
        }
        assertEquals(Duration.ofHours(24), sender.idempotencyWindow)
        for ((code, expected) in mapOf(
            0 to InvitationMailResult.RETRY, 429 to InvitationMailResult.RETRY,
            503 to InvitationMailResult.RETRY, 408 to InvitationMailResult.RETRY, 409 to InvitationMailResult.RETRY,
            400 to InvitationMailResult.FAILED, 302 to InvitationMailResult.FAILED,
            200 to InvitationMailResult.SENT, 202 to InvitationMailResult.SENT,
        )) {
            status = code
            assertEquals(expected, sender.send(mail))
        }
        assertEquals(9, requests.size)
        for (request in requests) {
            assertEquals("POST", request.method())
            assertEquals("https://api.resend.com/emails", request.uri().toString())
            assertEquals(Duration.ofSeconds(10), request.timeout().get())
            assertEquals("Bearer test", request.headers().firstValue("Authorization").get())
            assertEquals(mail.invitationId.toString(), request.headers().firstValue("Idempotency-Key").get())
            val subscriber = HttpResponse.BodySubscribers.ofString(Charsets.UTF_8)
            request.bodyPublisher().get().subscribe(object : Flow.Subscriber<ByteBuffer> {
                override fun onSubscribe(s: Flow.Subscription) = subscriber.onSubscribe(s)
                override fun onNext(value: ByteBuffer) = subscriber.onNext(listOf(value))
                override fun onError(t: Throwable) = subscriber.onError(t)
                override fun onComplete() = subscriber.onComplete()
            })
            val json = Json.parseToJsonElement(subscriber.body.toCompletableFuture().join()).jsonObject
            assertEquals("invite@example.org", json.text("from"))
            assertEquals("\"${mail.email}\"", json.getValue("to").jsonArray.single().toString())
            assertTrue(json.text("text")!!.endsWith(mail.link))
        }
    }

    @Test
    fun propagatesCancellation() {
        val sender = ResendInvitationSender("test", "invite@example.org") { throw CancellationException() }
        assertFailsWith<CancellationException> { runBlocking { sender.send(mail) } }
    }
}
