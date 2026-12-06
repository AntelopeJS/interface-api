import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The actor of a request: who acts. Modules widen it with their own fields by
 * declaration merging or by passing a subtype to `runWithRequestPrincipal`.
 */
export interface RequestPrincipal {
  /**
   * Stable identifier of the actor.
   */
  readonly id: string;
}

const storage = new AsyncLocalStorage<RequestPrincipal>();

/**
 * Returns the principal of the request being served, from any code the
 * request's call chain reaches: services, observers, handlers.
 *
 * @returns The principal, or undefined outside a request or when the request has none
 */
export function getRequestPrincipal(): RequestPrincipal | undefined {
  return storage.getStore();
}

/**
 * Runs `callback` with `principal` as the request principal for it and for
 * every asynchronous operation it starts. The implementation calls this
 * around the handlers of a request once it knows the actor.
 *
 * @param principal Actor of the request
 * @param callback Work to run under that principal
 * @returns What `callback` returns
 */
export function runWithRequestPrincipal<Result>(
  principal: RequestPrincipal,
  callback: () => Result,
): Result {
  return storage.run(principal, callback);
}
