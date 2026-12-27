import assert from "node:assert";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { connect } from "node:net";
import { text } from "node:stream/consumers";

import {
  DEFAULT_REQUEST_BODY_LIMIT,
  HTTPResult as LocalHTTPResult,
  ReadBody,
  StreamBody,
} from "../index";
import { isString } from "../guards";
import { createBodyTestContext, createRequestContext } from "./request-context";

function assertBodyListenersRemoved(request: IncomingMessage): void {
  assert.equal(request.listenerCount("data"), 0);
  assert.equal(request.listenerCount("end"), 0);
  assert.equal(request.listenerCount("error"), 0);
}

async function assertPayloadTooLarge(body: Promise<Buffer>): Promise<void> {
  await assert.rejects(body, (error) => {
    assert(error instanceof LocalHTTPResult);
    assert.equal(error.getStatus(), 413);
    assert.equal(error.getBody(), "Payload Too Large");
    return true;
  });
}

describe("ReadBody limits", () => {
  it("Accepts a normal body with the default limit", async () => {
    const test = createBodyTestContext();
    const body = ReadBody(test.context);
    test.request.push("normal body");
    test.request.push(null);

    assert.equal((await body).toString(), "normal body");
    assertBodyListenersRemoved(test.request);
  });

  it("Keeps the pending read in context.body for later readers", async () => {
    const test = createBodyTestContext();
    assert.equal(test.context.body, undefined);

    const body = ReadBody(test.context);
    test.request.push("shared");
    test.request.push(null);

    assert(test.context.body instanceof Promise);
    assert.equal((await test.context.body).toString(), "shared");
    assert.equal((await body).toString(), "shared");
    assert.equal((await ReadBody(test.context)).toString(), "shared");
  });

  it("Accepts a body exactly at the configured limit", async () => {
    const test = createBodyTestContext(4);
    const body = ReadBody(test.context, 4);
    test.request.push("test");
    test.request.push(null);

    assert.equal((await body).toString(), "test");
    assertBodyListenersRemoved(test.request);
  });

  it("Rejects an oversized Content-Length before adding listeners", async () => {
    const test = createBodyTestContext(DEFAULT_REQUEST_BODY_LIMIT + 1);

    await assertPayloadTooLarge(ReadBody(test.context));
    assert.equal(test.request.isPaused(), true);
    assertBodyListenersRemoved(test.request);
  });

  it("Rejects and stops an oversized chunked body", async () => {
    const test = createBodyTestContext();
    const body = ReadBody(test.context, 4);
    test.request.push("test");
    test.request.push("!");

    await assertPayloadTooLarge(body);
    assert.equal(test.request.isPaused(), true);
    assertBodyListenersRemoved(test.request);
  });

  it("Applies each limit across concurrent consumers", async () => {
    const test = createBodyTestContext(5);
    const permissiveBody = ReadBody(test.context, 8);
    const strictBody = ReadBody(test.context, 4);
    test.request.push("12345");
    test.request.push(null);

    assert.equal((await permissiveBody).toString(), "12345");
    await assertPayloadTooLarge(strictBody);
    assertBodyListenersRemoved(test.request);
  });

  it("Applies a stricter limit to an already cached body", async () => {
    const test = createBodyTestContext(5);
    const body = ReadBody(test.context, 8);
    test.request.push("12345");
    test.request.push(null);
    assert.equal((await body).toString(), "12345");

    await assertPayloadTooLarge(ReadBody(test.context, 4));
    assertBodyListenersRemoved(test.request);
  });

  it("Resumes for a permissive consumer after an earlier rejection", async () => {
    const test = createBodyTestContext();
    const strictBody = ReadBody(test.context, 4);
    test.request.push("12345");
    await assertPayloadTooLarge(strictBody);

    const body = ReadBody(test.context, 8);
    test.request.push(null);
    assert.equal((await body).toString(), "12345");
    assertBodyListenersRemoved(test.request);
  });
});

describe("ReadBody on a request that cannot be read", () => {
  it("Rejects when the client left before the read", async () => {
    const test = createBodyTestContext(10);
    test.request.push("abc");
    test.request.destroy();
    await once(test.request, "close");

    await assert.rejects(ReadBody(test.context), /closed before its body/);
    assertBodyListenersRemoved(test.request);
  });

  it("Rejects when the request closes without an error during the read", async () => {
    const test = createBodyTestContext(10);
    const body = ReadBody(test.context);
    test.request.push("abc");
    setImmediate(() => test.request.destroy());

    await assert.rejects(body, /closed before its body/);
    assertBodyListenersRemoved(test.request);
  });

  it("Rejects a body that StreamBody already read", async () => {
    const test = createBodyTestContext();
    test.request.push("abc");
    test.request.push(null);
    for await (const chunk of StreamBody(test.context)) assert(chunk);

    await assert.rejects(ReadBody(test.context), /already read/);
  });
});

describe("ReadBody over its limit on a keep-alive connection", () => {
  it("Serves the next request after refusing a chunked body", async () => {
    const server = createServer((request, response) => {
      if (request.url === "/next") {
        response.setHeader("Connection", "close").end("next");
        return;
      }
      void ReadBody(
        { ...createRequestContext(request), rawResponse: response },
        4,
      )
        .then(() => new LocalHTTPResult())
        .catch(() => new LocalHTTPResult(413))
        .then((result) => result.sendResponse(response));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address !== null && !isString(address), "Server listens on TCP");
    const socket = connect(address.port, "127.0.0.1");
    const size = 1024 * 1024;
    socket.write(
      `POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n${size.toString(16)}\r\n`,
    );
    socket.write(Buffer.alloc(size));
    socket.write("\r\n0\r\n\r\nGET /next HTTP/1.1\r\nHost: x\r\n\r\n");
    const stalled = setTimeout(() => socket.destroy(), 5000);

    try {
      const received = await text(socket);
      assert.deepEqual(received.match(/HTTP\/1\.1 \d+/g), [
        "HTTP/1.1 413",
        "HTTP/1.1 200",
      ]);
    } finally {
      clearTimeout(stalled);
      socket.destroy();
      server.closeAllConnections();
      server.close();
    }
  });
});
