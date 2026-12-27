import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  Class,
  DecoratorTarget,
} from "@antelopejs/interface-core/decorators";

import type { HTTPResult } from "./http-result";
import type { RequestPrincipal } from "./principal";
import type { RegisteredRouteHandler } from "./route-registry";

export type ControllerClass<T = object> = Class<T> & {
  /**
   * Create a sub-controller at the given sub-location.
   *
   * Example:
   * ```ts
   * class MyController extends Controller("admin") {
   *     // This controller is at the /admin location
   * }
   *
   * class SubController extends MyController.extend("user") {
   *     // This controller is at the /admin/user location
   * }
   * ```
   *
   * @param location Sub-location
   * @returns Sub-controller
   */
  extend: <T extends ControllerClass>(this: T, location: string) => T;

  /**
   * Full location of this controller.
   */
  location: string;
};

/**
 * Request context.
 */
export interface RequestContext {
  /**
   * Raw HTTP request.
   */
  rawRequest: IncomingMessage;

  /**
   * Raw HTTP response.
   */
  rawResponse: ServerResponse;

  /**
   * Request URL.
   */
  url: URL;

  /**
   * Request parameters extracted from the URL.
   */
  routeParameters: Record<string, string>;

  /**
   * The route that the request matched, in `handler` or `websocket` mode, with
   * the ID and handler that `getRegisteredRouteHandlers()` lists. An
   * implementation that supports it sets it before the first prefix handler
   * runs, so a monitor also reads it when a prefix answered or a handler threw.
   * A HEAD request that a GET route answers has that GET route. It is undefined
   * when no route matches, or when the implementation does not support it.
   */
  matchedRoute?: RegisteredRouteHandler;

  /**
   * Raw request body: the pending read that `ReadBody` stores here on
   * its first call, and that later calls reuse. It stays undefined until a
   * handler reads the body.
   */
  body?: Promise<Buffer>;

  /**
   * HTTPResponse object that will be sent on completion.
   */
  response: HTTPResult;

  /**
   * Error thrown during request processing, if any.
   */
  error?: unknown;

  /**
   * Websocket connection (the implementation's `WebsocketConnection`).
   */
  connection?: unknown;

  /**
   * The actor of the request. The code that authenticates it (a prefix
   * handler, a parameter provider or a computed controller property) sets it;
   * an implementation that supports it (api from the release
   * carrying AntelopeJS/api#199) runs the route's method under it, so
   * getRequestPrincipal() returns it below the route.
   */
  principal?: RequestPrincipal;
}

/**
 * For computed parameters, the source of the parameter:
 *
 * Provider => [Modifier...] => Parameter/Property in handler
 *
 * @template Value Type of the value the provider produces
 * @template Context Request context the provider reads: a `RequestContext`
 * that also holds the slots a controller decorator sets on the request
 * @param context Request context
 * @returns Value passed to modifiers or directly to the handler
 */
export type ParameterProvider<
  Value = unknown,
  Context extends RequestContext = RequestContext,
> = (context: Context) => Value;

/**
 * For computed parameters, a modifier in the chain of the parameter:
 *
 * Provider => [Modifier...] => Parameter/Property in handler
 *
 * @template Next Type of the value the modifier produces
 * @param context Request context
 * @param previous Previous value in the chain (Return value of provider or previous modifier)
 * @returns Value passed to next modifier or handler
 */
export type ParameterModifier<Next = unknown> = (
  context: RequestContext,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- modifiers enter a parameter through separate decorator calls, so the framework cannot know what the step below a stacked decorator produced, and no type connects the two
  previous: unknown,
) => Next;

/**
 * What a parameter provider reads from the request, or the content type of the
 * response stream it opens. A provider is an opaque function, so a tool that
 * describes the routes, such as an OpenAPI generator, reads this instead. No
 * request handling depends on it.
 */
export type ParameterSource =
  | {
      readonly in: "param" | "query" | "header";
      readonly name: string;
      /** Whether the provider reads every value of that name, as an array. */
      readonly multiple?: boolean;
    }
  | { readonly in: "body" | "response"; readonly contentType: string };

/**
 * Combination of a parameter provider and zero or more parameter modifiers.
 */
export interface ComputedParameter {
  /**
   * Source of the parameter. A provider that declared a `RequestContext`
   * subtype is stored here after `ControllerMeta.setProvider` widens it.
   */
  provider?: ParameterProvider;
  /**
   * What the provider reads; undefined when the decorator that set the
   * provider declares nothing.
   */
  source?: ParameterSource;
  modifiers: ParameterModifier[];
}

/**
 * Runs a ComputedParameter with the given context.
 *
 * @param context Request context
 * @param param Computed parameter chain
 * @param obj Controller instance, the `this` of provider and modifier calls
 * @returns Result
 */
export async function computeParameter(
  context: RequestContext,
  param: ComputedParameter | null,
  obj: InstanceType<ControllerClass>,
) {
  if (!param || !param.provider) {
    return undefined;
  }
  let val = await param.provider.apply(obj, [context]);
  for (const modifier of param.modifiers) {
    val = await modifier.apply(obj, [context, val]);
  }
  return val;
}

const inheritedModifierCounts = new WeakMap<ComputedParameter, number>();

/**
 * Metadata Class containing the Controller information.
 */
export class ControllerMeta {
  /**
   * Key symbol
   */
  public static key = Symbol();

  /**
   * Full location of the controller; undefined for a class that Controller did
   * not create, and for the prototypes GetMetadata walks above it
   */
  public readonly location: string | undefined;

  /**
   * Computed properties of the Controller (available to every handler)
   */
  public computed_props: Record<PropertyKey, ComputedParameter> = {};

  /**
   * Computed parameters (available only to its handler)
   */
  public computed_params: Record<
    PropertyKey,
    Record<number, ComputedParameter>
  > = {};

  constructor(owner: DecoratorTarget) {
    this.location = hasLocation(owner) ? owner.location : undefined;
  }

  /**
   * Copy the parent's computed properties and parameters into this metadata.
   * The copies are this controller's own, so a decorator on this controller
   * leaves the parent's registered handlers unchanged.
   *
   * @param parent Metadata of the parent controller
   */
  inherit(parent: ControllerMeta) {
    this.computed_props = {
      ...mapRecord(parent.computed_props, copyParameter),
      ...this.computed_props,
    };
    this.computed_params = {
      ...mapRecord(parent.computed_params, (params) =>
        Object.fromEntries(
          Object.entries(params).map(([index, param]) => [
            index,
            copyParameter(param),
          ]),
        ),
      ),
      ...this.computed_params,
    };
  }

  /**
   * Get the ComputedParameter on a given key
   *
   * @param key Handler key or Property key
   * @param param If used on a handler, parameter index
   * @returns ComputedParameter
   */
  getComputedParameter(key: PropertyKey, param: number | undefined) {
    if (param === undefined) {
      if (!Object.hasOwn(this.computed_props, key)) {
        this.computed_props[key] = { modifiers: [] };
      }
      return this.computed_props[key];
    } else {
      if (!Object.hasOwn(this.computed_params, key)) {
        this.computed_params[key] = [];
      }
      const params = this.computed_params[key];
      if (!Object.hasOwn(params, param)) {
        params[param] = { modifiers: [] };
      }
      return params[param];
    }
  }

  /**
   * Sets the parameter provider of the ComputedParameter on the given key, and
   * drops the modifiers that the key inherited from a parent controller
   *
   * @param key Handler key or Property key
   * @param param If used on a handler, parameter index
   * @param provider Parameter provider
   * @param source What the provider reads; it replaces the source of the
   * provider set before, even when omitted
   * @template Context Request context the provider reads
   */
  setProvider<Context extends RequestContext = RequestContext>(
    key: PropertyKey,
    param: number | undefined,
    provider: ParameterProvider<unknown, Context>,
    source?: ParameterSource,
  ) {
    const computed = this.getComputedParameter(key, param);
    computed.modifiers.splice(0, inheritedModifierCounts.get(computed) ?? 0);
    inheritedModifierCounts.delete(computed);
    // SAFETY: Context names the slots that the caller's controller decorator or prefix handler sets on the request before this provider runs, and computeParameter passes that same request object, so the provider receives the Context it declared.
    computed.provider = provider as ParameterProvider;
    computed.source = source;
  }

  /**
   * Adds a parameter modifier to the ComputedParameter on the given key
   *
   * @param key Handler key or Property key
   * @param param If used on a handler, parameter index
   * @param modifier Parameter modifier
   */
  addModifier(
    key: PropertyKey,
    param: number | undefined,
    modifier: ParameterModifier,
  ) {
    this.getComputedParameter(key, param).modifiers.push(modifier);
  }

  /**
   * Get the list of ComputedParameter for a given handler
   *
   * @param key Handler key
   * @returns ComputedParameter list
   */
  getParameterArray(key: PropertyKey) {
    const paramsMap = Object.hasOwn(this.computed_params, key)
      ? this.computed_params[key]
      : {};
    const paramsMax = Object.keys(paramsMap)
      .map((val) => parseInt(val, 10))
      .reduce((a, b) => Math.max(a, b), 0);
    const params = [];
    for (let i = 0; i <= paramsMax; ++i) {
      params[i] = Object.hasOwn(paramsMap, i) ? paramsMap[i] : null;
    }
    return params;
  }
}

/**
 * Create a new API Controller at the given root location.
 *
 * @param location Root location
 * @param base Optional base Controller to inherit properties from
 * @returns New Controller
 */
export function Controller(location: string): ControllerClass<object>;
export function Controller<T extends object>(
  location: string,
  base: Class<T>,
): ControllerClass<T>;
export function Controller<T extends object>(
  location: string,
  base?: Class<T>,
): ControllerClass<T> | ControllerClass<object> {
  if (!base) {
    return Object.assign(class {}, { location, extend });
  }
  return Object.assign(class extends base {}, { location, extend });
}

function mapRecord<V>(record: Record<PropertyKey, V>, map: (value: V) => V) {
  const mapped: Record<PropertyKey, V> = {};
  for (const key of Reflect.ownKeys(record)) {
    if (Object.hasOwn(record, key)) {
      mapped[key] = map(record[key]);
    }
  }
  return mapped;
}

function copyParameter(param: ComputedParameter): ComputedParameter {
  const copy = { ...param, modifiers: [...param.modifiers] };
  inheritedModifierCounts.set(copy, copy.modifiers.length);
  return copy;
}

function hasLocation<O extends object>(
  owner: O,
): owner is O & { location: string } {
  return "location" in owner && typeof owner.location === "string";
}

/**
 * Whether the class that built a decorated prototype is one Controller created:
 * it carries the static `location` and `extend` that Controller assigns.
 */
export function isControllerClass(owner: Function): owner is ControllerClass {
  return (
    hasLocation(owner) &&
    "extend" in owner &&
    typeof owner.extend === "function"
  );
}

function extend<E extends ControllerClass>(this: E, location: string): E {
  return Object.assign(class extends this {}, {
    location: `${this.location}/${location}`,
    extend,
  });
}

/**
 * Create a partial controller that reuses the same location as the given controller.
 *
 * This is useful when routes are split across multiple files while sharing the
 * same controller context/computed properties.
 *
 * @param controller Base controller class
 * @returns Controller class at the same location
 */
export function PartialController<T extends object>(
  controller: ControllerClass<T>,
): ControllerClass<T> {
  return Controller(controller.location, controller);
}
