import amqp from "amqplib";

const exchange = "swiftcart.events";
const deadLetterExchange = "swiftcart.events.dead";
let publisher;

async function getPublisher() {
  if (publisher) return publisher;
  const connection = await amqp.connect(process.env.AMQP_URL);
  connection.on("close", () => { publisher = undefined; });
  connection.on("error", (error) => console.error("RabbitMQ publisher error:", error.message));
  const channel = await connection.createConfirmChannel();
  await channel.assertExchange(exchange, "topic", { durable: true });
  publisher = { connection, channel };
  return publisher;
}

export async function publish(eventType, payload) {
  const { channel } = await getPublisher();
  channel.publish(exchange, eventType, Buffer.from(JSON.stringify(payload)), {
    persistent: true,
    contentType: "application/json",
    messageId: payload.eventId,
    timestamp: Date.now(),
  });
  await channel.waitForConfirms();
}

export function startOutbox(db, serviceName) {
  let draining = false;
  const drain = async () => {
    if (draining) return;
    draining = true;
    try {
      const events = db.prepare("SELECT id, event_type, payload FROM outbox WHERE published_at IS NULL ORDER BY created_at LIMIT 50").all();
      for (const event of events) {
        await publish(event.event_type, JSON.parse(event.payload));
        db.prepare("UPDATE outbox SET published_at = datetime('now') WHERE id = ?").run(event.id);
      }
    } catch (error) {
      console.error(`[${serviceName}] outbox publish failed:`, error.message);
    } finally {
      draining = false;
    }
  };
  void drain();
  const timer = setInterval(() => void drain(), 1000);
  timer.unref();
}

export function consume(queueName, routingKeys, handler) {
  const connect = async () => {
    try {
      const connection = await amqp.connect(process.env.AMQP_URL);
      const channel = await connection.createChannel();
      await channel.assertExchange(exchange, "topic", { durable: true });
      await channel.assertExchange(deadLetterExchange, "direct", { durable: true });
      const queue = await channel.assertQueue(queueName, {
        durable: true,
        deadLetterExchange,
        deadLetterRoutingKey: `${queueName}.dead`,
      });
      await channel.assertQueue(`${queueName}.dead`, { durable: true });
      await channel.bindQueue(`${queueName}.dead`, deadLetterExchange, `${queueName}.dead`);
      for (const key of routingKeys) await channel.bindQueue(queue.queue, exchange, key);
      await channel.prefetch(1);
      await channel.consume(queue.queue, async (message) => {
        if (!message) return;
        try {
          await handler(JSON.parse(message.content.toString("utf8")));
          channel.ack(message);
        } catch (error) {
          console.error(`[${queueName}] event handler failed:`, error.message);
          channel.nack(message, false, false);
        }
      });
      connection.on("error", (error) => console.error(`[${queueName}] RabbitMQ error:`, error.message));
      connection.on("close", () => setTimeout(() => void connect(), 2000).unref());
    } catch (error) {
      console.error(`[${queueName}] RabbitMQ connection failed:`, error.message);
      setTimeout(() => void connect(), 2000).unref();
    }
  };
  void connect();
}

export function newEventId() {
  return globalThis.crypto.randomUUID();
}
