import assert from "node:assert";
import type { PassThrough } from "node:stream";
import { MakeParameterDecorator } from "@antelopejs/interface-core/decorators";

import {
  BodyStream,
  Controller,
  Get,
  getRegisteredRoutes,
  JSONBody,
  MultiParameter,
  Parameter,
  Post,
  type QueryValue,
  RawBody,
  SetParameterProvider,
  WriteStream,
} from "../index";

const Opaque = MakeParameterDecorator((target, key, index) =>
  SetParameterProvider(target, key, index, () => "opaque"),
);

const Ticket = MakeParameterDecorator((target, key, index) =>
  SetParameterProvider(
    target,
    key,
    index,
    (context) => context.rawRequest.headers["x-ticket"],
    { in: "header", name: "x-ticket" },
  ),
);

class SourceController extends Controller("/parameter-source") {
  @Parameter("locale", "query")
  declare locale: QueryValue;

  @Get("read/:id")
  sourcesRead(
    @Parameter("id") _id: string,
    @Parameter("page", "query") _page: QueryValue,
    @Parameter("X-Trace", "header") _trace: string | undefined,
    @MultiParameter("tag") _tags: string[],
    @Ticket() _ticket: string | undefined,
  ) {}

  @Post("json")
  sourcesJson(@JSONBody() _body: { title: string }) {}

  @Post("raw")
  sourcesRaw(@RawBody() _body: Buffer) {}

  @Post("chunks")
  sourcesChunks(@BodyStream() _body: AsyncIterable<Uint8Array>) {}

  @Get("events")
  sourcesEvents(
    @WriteStream("text/event-stream") _events: PassThrough,
    @WriteStream() _text: PassThrough,
  ) {}

  @Get("inherited")
  sourcesInherited(@Parameter("page", "query") _page: QueryValue) {}
}

class OverridingController extends SourceController.extend("child") {
  @Get("overridden")
  override sourcesInherited(@Opaque() _page: QueryValue) {}
}

function routeAt(location: string) {
  const route = getRegisteredRoutes().find(
    (candidate) => candidate.location === `/parameter-source/${location}`,
  );
  assert.ok(route, `no route at ${location}`);
  return route;
}

function sourcesAt(location: string) {
  return routeAt(location).parameters.map((parameter) => parameter?.source);
}

describe("ComputedParameter.source", () => {
  it("names what each request parameter reads, a custom decorator's included", () => {
    assert.deepStrictEqual(sourcesAt("read/:id"), [
      { in: "param", name: "id" },
      { in: "query", name: "page" },
      { in: "header", name: "X-Trace" },
      { in: "query", name: "tag", multiple: true },
      { in: "header", name: "x-ticket" },
    ]);
  });

  it("names the content type a body decorator reads or a write stream sends", () => {
    assert.deepStrictEqual(sourcesAt("json"), [
      { in: "body", contentType: "application/json" },
    ]);
    assert.deepStrictEqual(sourcesAt("raw"), [
      { in: "body", contentType: "*/*" },
    ]);
    assert.deepStrictEqual(sourcesAt("chunks"), [
      { in: "body", contentType: "*/*" },
    ]);
    assert.deepStrictEqual(sourcesAt("events"), [
      { in: "response", contentType: "text/event-stream" },
      { in: "response", contentType: "text/plain" },
    ]);
  });

  it("covers a decorated controller property", () => {
    assert.deepStrictEqual(routeAt("json").properties.locale.source, {
      in: "query",
      name: "locale",
    });
  });

  it("drops the inherited source when an override sets a provider that declares nothing", () => {
    assert.ok(OverridingController.location.endsWith("/child"));
    assert.deepStrictEqual(sourcesAt("child/overridden"), [undefined]);
    assert.deepStrictEqual(sourcesAt("inherited"), [
      { in: "query", name: "page" },
    ]);
  });
});
