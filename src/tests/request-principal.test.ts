import assert from "node:assert";
import { getRequestPrincipal, runWithRequestPrincipal } from "../index";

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
    assert.strictEqual(seen, principal);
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
});
