---
name: api-interface
description: Provides decorator-based HTTP controllers and WebSocket routing for AntelopeJS modules - Controller, Get/Post/Put/Delete/Route, Prefix/Postfix/Monitor handlers, parameter injection (Parameter, JSONBody, RawBody, Context, WriteStream, Connection), HTTPResult responses, and CORS configuration. Use when code imports "@antelopejs/interface-api", or when asked to add an HTTP endpoint, REST route, API controller, WebSocket handler, streamed/SSE response, request middleware (prefix/postfix), or CORS settings in an AntelopeJS project, or when symbols like HTTPResult, RequestContext, WebsocketHandler, RegisterRoute, or Listen appear.
category: antelopejs-interface
tags: [antelopejs, http, api, websocket, controllers]
---

# API Interface

Decorator-based HTTP framework interface. Route decorators run on the consumer
side: defining a controller class registers its handlers immediately (at class
definition time) into a registering proxy. The actual HTTP server lives in the
implementing module; `Listen`, `GetControllerInstance`, `GetCorsConfig`, and
`SetCorsConfig` are async interface functions that cross the proxy to it, so
they always return Promises and resolve once an implementation is attached.

## Imports

Everything is exported from the package root (no subpaths):

```ts
import {
  Controller,
  PartialController,
  Get,
  Post,
  Put,
  Delete,
  Route,
  Prefix,
  Postfix,
  Monitor,
  WebsocketHandler,
  HandlerPriority,
  Parameter,
  MultiParameter,
  JSONBody,
  RawBody,
  Context,
  Result,
  WriteStream,
  Connection,
  Transform,
  HTTPResult,
  RequestContext,
  Listen,
  GetControllerInstance,
  GetCorsConfig,
  SetCorsConfig,
  getRequestPrincipal,
  runWithRequestPrincipal,
  RequestPrincipal,
} from "@antelopejs/interface-api";
```

## Consuming: define a controller

```ts
import {
  Controller,
  Get,
  Post,
  Parameter,
  JSONBody,
  HTTPResult,
} from "@antelopejs/interface-api";

export class BookController extends Controller("/books") {
  @Get(":id")
  async getBook(@Parameter("id") id: string) {
    return new HTTPResult(200, { id }); // non-string body -> JSON + application/json
  }

  @Post() // no location -> registers POST /books/createBook (method name becomes the path segment)
  async createBook(@JSONBody() body: { title: string }) {
    return new HTTPResult(201, body);
  }
}
```

To test whether a value is an `HTTPResult`, use `IsHTTPResult(value)` rather
than `value instanceof HTTPResult`: `instanceof` is false for a result built by
another copy of the package. A spread copy of a result is not an `HTTPResult`.

Sub-paths: `class Sub extends BookController.extend("archive") {}` mounts at
`/books/archive`. `PartialController(BookController)` reuses the same location
(and inherited computed properties) to split routes across files.

Typing: `Controller(location)` returns a `ControllerClass<object>`, so a bare
`ControllerClass` instance has no string index. To type the instances, pass a
base class: `Controller(location, Base)` returns a `ControllerClass<Base>`
that extends `Base`.

```ts
class Store {
  books = new Map<string, string>();
}

export class StoreController extends Controller("/store", Store) {
  @Get(":id")
  async getBook(@Parameter("id") id: string) {
    return new HTTPResult(200, this.books.get(id) ?? "");
  }
}
```

Route decorators apply only to classes built by `Controller`,
`PartialController` or `extend`, and to classes that extend them. On any other
class, the decorator throws `TypeError: Route decorators apply to Controller
classes; <name> has no location` when the class is defined.

## Gotchas

- All decorators are factories and MUST be called, even with zero args:
  `@JSONBody()`, `@RawBody()`, `@Context()`, `@Result()`, `@Connection()`,
  `@WriteStream()`, `@Get()`. A bare `@JSONBody` compiles but silently injects
  nothing (the parameter is `undefined` at runtime).
- Argument order differs: `@Get/@Post/@Put/@Delete(location?, mode?)` take the
  location first, but `@Prefix/@Postfix/@Monitor(method, location, priority?)`
  take the HTTP method first, and the location is required. They match their
  location and every route below it, so `""` as location covers all routes of
  the controller; a location containing `*` fails to typecheck (`*` is a
  literal segment, not a wildcard).
- `@Get()` with no location uses the method name as the path segment.
- Prefix handlers run before the main handler (auth/validation); if a prefix
  handler returns a truthy value, that value becomes the response and the main
  handler is skipped. `false`, `0` or `""` lets the main handler run. Postfix handlers run after and can modify the response
  via `@Result()`; if a postfix handler returns a truthy value, subsequent postfix
  handlers are skipped. Monitor handlers run after processing regardless of
  success and their return value is ignored. `context.matchedRoute` gives them
  the `id` and `handler` of the route the request matched, also when a prefix
  answered or the route threw; it is `undefined` when no route matches or when
  the implementation does not set it.
- `HandlerPriority` orders competing prefix/postfix/monitor handlers; lower
  values run first (`HIGHEST = 0`).
- `@Parameter(name, source)` defaults to `source: "param"` (route params like
  `:id`); use `"query"` or `"header"` explicitly (there is no `Header` decorator: read a header with
  `@Parameter("authorization", "header")`). A `"query"` value is `true` for
  `?name` and `?name=`, so type it `string | true | undefined` (or `unknown`):
  the compiler refuses `string`, even with a stacked `@Transform`: convert in
  the handler instead. `@MultiParameter` defaults to `"query"` and
  returns an array.
- Streaming/SSE: inject `@WriteStream(contentType)` (a `PassThrough`) or call
  `response.getWriteStream()`; the response then ignores the body string.
  Nothing is sent until the handler returns `context.response`: write the
  stream from a background task and return at once, never await the writes.
- WebSocket routes use `@WebsocketHandler(location)` with `@Connection()` to
  get the socket; they are matched as GET upgrades. `@Connection()` on a
  handler parameter applies in `websocket` and `monitor` mode; in `handler`,
  `prefix` or `postfix` mode the route decorator throws a `TypeError` when the
  class is defined. A monitor gets `undefined` for an HTTP request.
- Custom injection: build your own decorators with `SetParameterProvider` /
  `AddParameterModifier` (provider -> modifiers chain, each may be async),
  wrapped with `MakeParameterDecorator` from
  `@antelopejs/interface-core/decorators` (not exported by this package), or
  attach per-value transforms with `@Transform(fn)`. `ParameterProvider<Value>`
  and `ParameterModifier<Next>` type the value they produce (default `unknown`;
  a modifier receives its previous value as `unknown`);
  `ParameterProvider<Value, Context>` also names the context a provider reads
  (a `RequestContext` subtype holding a slot a controller decorator or prefix
  handler sets; `SetParameterProvider` infers it, nothing checks the route
  sets it);
  the optional last argument of `SetParameterProvider` is a `ParameterSource`
  (`{ in: "header", name }`, `{ in: "body", contentType }`) that says what the
  provider reads: pass it so tools that describe the routes see the parameter,
  the built-in decorators already do;
  `context.body` is the `Promise<Buffer>` that `ReadBody` caches, undefined
  until a handler reads the body.
- Providing this interface is the job of an HTTP server module (it implements
  the interface functions and consumes the registered route handlers); normal
  application code only consumes the decorators above.

- `getRequestPrincipal()` returns the actor of the request being served from
  any code below a route (services, observers), and `undefined` outside a
  request. The implementation sets it with `runWithRequestPrincipal`; a module
  calls that only to run work under a known actor.
- Authenticating code (a prefix handler or a parameter provider) sets
  `context.principal`; an implementation that supports it (`@antelopejs/api`
  from the release carrying AntelopeJS/api#199) runs the route under it, so
  `getRequestPrincipal()` returns it below the route. `RequestPrincipal` has an
  `id`; widen it by declaration merging of the `RequestPrincipal` interface in
  `@antelopejs/interface-api`, with optional fields. Example in
  `docs/3.http-handling.md`.

## Reference

Deeper reference lives in this package's `docs/` (Introduction, Controllers,
HTTP Handling, Parameter Handling) and in `dist/index.d.ts`. Do not guess APIs
beyond those files.
