import assert from "node:assert";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import type { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

import { HTTPResult } from "../index";
import { isString } from "../guards";

const SETTLE_MS = 50;

type Send = (result: HTTPResult, response: ServerResponse) => void;

/** Serves one stream response, and hands the client socket and the stream to `check`. */
async function serveStream(
  method: "GET" | "HEAD",
  send: Send,
  check: (client: Socket, stream: PassThrough) => Promise<void>,
): Promise<void> {
  const result = new HTTPResult();
  const stream = result.getWriteStream();
  stream.write("first");
  const server = createServer((_request, response) => send(result, response));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address !== null && !isString(address), "Server listens on TCP");
  const client = connect(address.port, "127.0.0.1");
  try {
    client.write(`${method} / HTTP/1.1\r\nHost: x\r\n\r\n`);
    await once(client, "data");
    await check(client, stream);
  } finally {
    client.destroy();
    server.closeAllConnections();
    server.close();
  }
}

describe("Stream response lifecycle", () => {
  it("Survives a producer that writes after a HEAD response", async () => {
    await serveStream(
      "HEAD",
      (result, response) => result.sendHeadResponse(response),
      async (_client, stream) => {
        stream.write("later");
        await delay(SETTLE_MS);
        assert.equal(stream.destroyed, true, "The producer can see the end");
      },
    );
  });

  it("Closes the connection when the producer fails", async () => {
    await serveStream(
      "GET",
      (result, response) => result.sendResponse(response),
      async (client, stream) => {
        client.resume();
        stream.destroy(new Error("producer failed"));
        await Promise.race([
          once(client, "close"),
          delay(2000).then(() => assert.fail("The connection stayed open")),
        ]);
      },
    );
  });

  it("Destroys the stream when the client leaves", async () => {
    await serveStream(
      "GET",
      (result, response) => result.sendResponse(response),
      async (client, stream) => {
        client.destroy();
        await delay(SETTLE_MS);
        for (let i = 0; i < 20; i++) stream.write(Buffer.alloc(65536));
        await delay(SETTLE_MS);
        assert.equal(stream.destroyed, true);
        assert.equal(stream.readableLength + stream.writableLength, 0);
      },
    );
  });
});
