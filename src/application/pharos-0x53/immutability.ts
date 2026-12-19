/**
 * Shared runtime immutability primitive.
 *
 * Deep-freezes plain objects and arrays in place, rejecting any value it
 * cannot protect (typed arrays, buffers, class instances, etc.) with
 * `ImmutabilityError` rather than silently skipping or copying it. Callers
 * must treat a throw as fail-closed: never as success.
 */

/** Raised when a value cannot be made immutable by this build. */
export class ImmutabilityError extends Error {
  constructor(
    /** Dotted/indexed path to the offending value, e.g. `transaction.accessList[0]`. */
    readonly path: string,
    /** What was found and why it could not be protected. */
    readonly detail: string,
  ) {
    super(`immutability: cannot protect ${path} (${detail})`);
    this.name = 'ImmutabilityError';
  }
}

/** Freeze a single node, converting any freeze failure into a typed, fail-closed error. */
function freezeNode(node: object, path: string): void {
  try {
    Object.freeze(node);
  } catch (cause) {
    throw new ImmutabilityError(
      path,
      `Object.freeze threw: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
}

/**
 * Recursively freeze a value, bottom-up so a partially frozen structure is
 * never observable as "frozen parent, mutable child".
 */
function freezeValue(value: unknown, path: string, seen: Set<object>): void {
  if (value === null) return;

  switch (typeof value) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'bigint':
    case 'undefined':
    case 'symbol':
      return;
    case 'object':
      break;
    default:
      throw new ImmutabilityError(path, `unsupported type '${typeof value}'`);
  }

  const node = value as object;
  /* Guard cycles so the walk is total rather than relying on acyclic inputs. */
  if (seen.has(node)) return;
  seen.add(node);

  if (Array.isArray(node)) {
    for (let index = 0; index < node.length; index += 1) {
      freezeValue(node[index], `${path}[${index}]`, seen);
    }
    freezeNode(node, path);
    return;
  }

  const prototype = Object.getPrototypeOf(node);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new ImmutabilityError(
      path,
      `unsupported object type '${Object.prototype.toString.call(node)}'`,
    );
  }

  for (const key of Object.keys(node as Record<string, unknown>)) {
    freezeValue((node as Record<string, unknown>)[key], `${path}.${key}`, seen);
  }
  freezeNode(node, path);
}

/**
 * Deep-freeze `value` in place, reporting any failure against `path`.
 *
 * In place so canonical encoding and object identity are preserved. Idempotent.
 *
 * @throws {ImmutabilityError} when a reachable value cannot be protected.
 */
export function deepFreeze(value: unknown, path: string): void {
  try {
    freezeValue(value, path, new Set<object>());
  } catch (cause) {
    if (cause instanceof ImmutabilityError) throw cause;
    throw new ImmutabilityError(
      path,
      `walk threw: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
}
