import assert from "node:assert";
import type { PassThrough } from "node:stream";

import {
  Context,
  Controller,
  Get,
  type RequestContext,
  WriteStream,
} from "../index";
import { URL_BASE } from "./fetch-test";

const FIRST_CHUNK = "Starting stream\n";
const LAST_CHUNK = "Stream complete\n";

let endStream = () => {};

export class TestStreamResponseController extends Controller(
  "/stream-response",
) {
  @Get()
  streamData(
    @Context() context: RequestContext,
    @WriteStream() stream: PassThrough,
  ) {
    stream.write(FIRST_CHUNK);
    endStream = () => stream.end(LAST_CHUNK);
    return context.response;
  }
}

describe("Stream response", () => {
  it("Delivers the first chunk before the stream ends", async () => {
    const res = await fetch(`${URL_BASE}/stream-response/streamData`);
    assert(res.body, "Response has a body");
    let body = "";
    for await (const text of res.body.pipeThrough(new TextDecoderStream())) {
      body += text;
      if (body === FIRST_CHUNK) endStream();
    }
    assert.equal(body, FIRST_CHUNK + LAST_CHUNK);
  });
});
