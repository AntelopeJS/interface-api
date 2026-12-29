import { Socket } from "node:net";
import { IncomingMessage, ServerResponse } from "node:http";

import { HTTPResult, type RequestContext } from "../index";
import { isString } from "../guards";

export function createRequest(): IncomingMessage {
  return new IncomingMessage(new Socket());
}

export function createRequestContext(
  request: IncomingMessage = createRequest(),
): RequestContext {
  return {
    rawRequest: request,
    rawResponse: new ServerResponse(request),
    url: new URL("http://127.0.0.1:5010"),
    routeParameters: {},
    response: new HTTPResult(),
  };
}

export function createBodyTestContext(contentLength?: number) {
  const request = createRequest();
  if (contentLength !== undefined) {
    request.headers["content-length"] = contentLength.toString();
  }
  return { request, context: createRequestContext(request) };
}

export function isRequestContext(value: unknown): value is RequestContext {
  return (
    typeof value === "object" &&
    value !== null &&
    "rawRequest" in value &&
    value.rawRequest instanceof IncomingMessage &&
    "rawResponse" in value &&
    value.rawResponse instanceof ServerResponse &&
    "url" in value &&
    value.url instanceof URL &&
    "routeParameters" in value &&
    typeof value.routeParameters === "object" &&
    value.routeParameters !== null &&
    Object.values(value.routeParameters).every(isString) &&
    "response" in value &&
    value.response instanceof HTTPResult
  );
}
