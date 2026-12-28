import assert from "node:assert";
import { once } from "node:events";
import WebSocket from "ws";
import { Connection, Controller, WebsocketHandler } from "../index";

import { URL_BASE } from "./fetch-test";

export class TestWebsocketController1 extends Controller(
  "/websocket/controller1",
) {
  @WebsocketHandler()
  test(@Connection() connection: WebSocket) {
    connection.on("message", (message) => {
      assert(Buffer.isBuffer(message));
      connection.send(`Echo ${message.toString()}`);
      connection.close();
    });
  }
}

describe("WebSocket", () => {
  it("Carries messages both ways, then the server's close", async () => {
    const ws = new WebSocket(`${URL_BASE}/websocket/controller1/test`);
    await once(ws, "open");
    const received = once(ws, "message");
    const closed = once(ws, "close");

    ws.send("Ok");

    assert.equal(String((await received)[0]), "Echo Ok");
    await closed;
  });
});
