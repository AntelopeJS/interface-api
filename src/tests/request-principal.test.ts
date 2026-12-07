import assert from "node:assert";
import { getRequestPrincipal, runWithRequestPrincipal } from "../index";
import { createRequestContext } from "./request-context";

describe("Request principal", () => {
  it("is undefined outside a request", () => {
    assert.strictEqual(getRequestPrincipal(), undefined);
  });

  it("is readable below the run, across awaits", async () => {
    const principal = { id: "user-1" };
    const seen = await runWithRequestPrincipal(principal, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return getRequestPrincipal();
    });
    assert.deepStrictEqual({ ...seen }, { id: "user-1" });
    assert.strictEqual(getRequestPrincipal(), undefined);
  });

  it("keeps concurrent runs apart", async () => {
    const read = (id: string) =>
      runWithRequestPrincipal({ id }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        return getRequestPrincipal()?.id;
      });
    assert.deepStrictEqual(await Promise.all([read("a"), read("b")]), [
      "a",
      "b",
    ]);
  });

  it("is an optional field of the request context", () => {
    const context = createRequestContext();
    assert.strictEqual(context.principal, undefined);
    context.principal = { id: "user-1" };
    assert.strictEqual(context.principal.id, "user-1");
  });
});
