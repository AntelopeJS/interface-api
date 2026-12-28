import { PassThrough, pipeline } from "node:stream";
import type { OutgoingHttpHeaders, ServerResponse } from "node:http";
import { Logging } from "@antelopejs/interface-core/logging";

import { isString } from "./guards";

const SERVER_ERROR_BODY_LOG_LIMIT = 2048;

const FRAMING_HEADERS: ReadonlySet<string> = new Set([
  "content-length",
  "trailer",
  "transfer-encoding",
]);

/**
 * A response body: a string, sent as is, or a value `JSON.stringify` writes as JSON.
 *
 * Objects take a string index signature, so a value typed by an `interface`
 * is accepted only once spread (`{ ...value }`) or typed by a type alias.
 * Values with a `toJSON` method (`Date`, `Buffer`) are written through it.
 */
export type HTTPBody =
  | string
  | number
  | boolean
  | null
  | readonly HTTPBody[]
  | { readonly [key: string]: HTTPBody | undefined }
  | { toJSON(): HTTPBody };

function deleteHeader(headers: OutgoingHttpHeaders, name: string) {
  const lowerCaseName = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lowerCaseName) {
      delete headers[key];
    }
  }
}

const HTTP_RESULT_BRAND = Symbol.for("@antelopejs/interface-api/HTTPResult");

/**
 * Whether a value is an `HTTPResult`, including one built by another copy of this package.
 *
 * `instanceof HTTPResult` is false across copies, so test with this guard instead.
 *
 * @param value Value to test
 * @returns True when the value carries the non-enumerable brand every `HTTPResult` sets to true
 */
export function IsHTTPResult<T>(value: T): value is T & HTTPResult {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.getOwnPropertyDescriptor(value, HTTP_RESULT_BRAND)?.value === true
  );
}

/**
 * Result object of an API call.
 *
 * This object contains the status, body & content type, and additional headers.
 */
export class HTTPResult {
  declare private readonly [HTTP_RESULT_BRAND]: true;
  private status = 200;
  private body = "";
  private contentType = "text/plain";
  private stream?: PassThrough;
  private errorLogged = false;
  /**
   * Additional response headers
   */
  private headers?: Record<string, string>;

  /**
   * Create a new HTTPResult from the given body or previous HTTPResult and the provided headers.
   *
   * @param res Body or HTTPResult - The content to be included in the response
   * @param headers Additional headers to apply to the response
   * @param defaultStatus Status code to use if creating a new HTTPResult (default: 200)
   * @returns New HTTPResult with the specified headers
   */
  public static withHeaders(
    res: HTTPResult | HTTPBody | undefined,
    headers: Record<string, string>,
    defaultStatus = 200,
  ) {
    const result = IsHTTPResult(res) ? res : new HTTPResult(defaultStatus, res);
    for (const [key, val] of Object.entries(headers)) {
      result.addHeader(key, val);
    }
    return result;
  }

  /**
   * @param status Status code
   * @param body Response body
   * @param type Content type
   */
  public constructor(status = 200, body?: HTTPBody, type?: string) {
    Object.defineProperty(this, HTTP_RESULT_BRAND, { value: true });
    this.setBody(body, type);
    this.setStatus(status);
  }

  /**
   * Set the response status.
   *
   * @param status HTTP status code (e.g., 200, 404, 500)
   */
  public setStatus(status: number) {
    this.status = status;
  }

  /**
   * Get the response status.
   *
   * @returns Status code
   */
  public getStatus(): number {
    return this.status;
  }

  /**
   * Set the body of the response and its content type.
   *
   * @param body Body string, sent as is, or value written as JSON
   * @param type Content type
   */
  public setBody(body: HTTPBody | undefined, type?: string) {
    if (body === undefined || isString(body)) {
      this.body = isString(body) ? body : "";
      this.contentType = type ?? "text/plain";
    } else {
      this.body = JSON.stringify(body);
      this.contentType = type ?? "application/json";
    }
  }

  /**
   * Get the body of the response.
   *
   * @returns Body text: the string given, or the JSON text of any other body
   */
  public getBody(): string {
    return this.body;
  }

  /**
   * Get the content type of the response.
   *
   * @returns Content type
   */
  public getContentType(): string {
    return this.contentType;
  }

  private getMutableHeaders(): Record<string, string> {
    if (!this.headers) {
      this.headers = {};
    }
    return this.headers;
  }

  /**
   * Add an additional header to the response.
   *
   * @param name Header name
   * @param value Header value
   */
  public addHeader(name: string, value: string) {
    this.getMutableHeaders()[name] = value;
  }

  /**
   * Remove an additional header from the response.
   *
   * @param name Header name, in any case
   */
  public removeHeader(name: string) {
    if (this.headers) {
      deleteHeader(this.headers, name);
    }
  }

  /**
   * Get the headers key-value store.
   *
   * @returns Headers object
   */
  public getHeaders(): Record<string, string> {
    return this.getMutableHeaders();
  }

  /**
   * Read the headers without creating the headers key-value store.
   *
   * @returns Current headers, or undefined when no header has been added or retrieved
   */
  public peekHeaders(): Readonly<Record<string, string>> | undefined {
    return this.headers;
  }

  /**
   * Sets this response to be long-lived and gets its writable stream.
   * Use this for long-running responses like Server-Sent Events or streaming data.
   *
   * @param type Content type for the stream (default: 'text/plain')
   * @param status HTTP status code for the response (default: 200)
   * @returns Response write stream for sending data
   */
  public getWriteStream(type = "text/plain", status = 200): PassThrough {
    if (!this.stream) {
      this.stream = new PassThrough();
      this.stream.on("error", () => {});
    }
    this.contentType = type;
    this.status = status;
    this.body = "";
    return this.stream;
  }

  /**
   * Tests if this response is in stream mode.
   *
   * @returns Stream mode enabled
   */
  public isStream(): boolean {
    return !!this.stream;
  }

  private logServerError(res: ServerResponse) {
    if (this.status !== 500 || this.errorLogged) {
      return;
    }
    this.errorLogged = true;
    const body =
      this.body.length > SERVER_ERROR_BODY_LOG_LIMIT
        ? `${this.body.slice(0, SERVER_ERROR_BODY_LOG_LIMIT)}... [truncated]`
        : this.body;
    Logging.Error(
      `HTTP 500 ${res.req?.method ?? "?"} ${res.req?.url ?? "?"}: ${body}`,
    );
  }

  /**
   * Send response without the body.
   *
   * @param res Response object
   */
  public sendHeadResponse(res: ServerResponse) {
    this.logServerError(res);
    res.writeHead(this.status, this.outgoingHeaders()).end();
    if (this.stream) {
      this.stream.end().destroy();
    }
  }

  /**
   * Send response. A body that is not a stream is sent with its
   * `Content-Length`, unless the status carries no body (1xx, 204, 304) or
   * the headers of this result or of `res` already set `Content-Length`,
   * `Transfer-Encoding` or `Trailer`.
   *
   * @param res Response object
   */
  public sendResponse(res: ServerResponse, abortStream = false) {
    this.logServerError(res);
    const headers = this.outgoingHeaders();
    if (this.stream && !abortStream) {
      res.writeHead(this.status, headers);
      pipeline(this.stream, res, (error) => {
        if (error && error.code !== "ERR_STREAM_PREMATURE_CLOSE") {
          Logging.Error("Stream response failed:", error);
        }
      });
      return;
    }
    if (this.hasUnframedBody(res)) {
      headers["Content-Length"] = Buffer.byteLength(this.body);
    }
    res.writeHead(this.status, headers).end(this.body);
  }

  private outgoingHeaders(): OutgoingHttpHeaders {
    const headers: OutgoingHttpHeaders = { ...this.headers };
    deleteHeader(headers, "Content-Type");
    headers["Content-Type"] = this.contentType;
    return headers;
  }

  private hasUnframedBody(res: ServerResponse): boolean {
    const status = this.status | 0;
    if (status < 200 || status === 204 || status === 304) {
      return false;
    }
    const names = [...Object.keys(this.headers ?? {}), ...res.getHeaderNames()];
    return !names.some((name) => FRAMING_HEADERS.has(name.toLowerCase()));
  }
}
