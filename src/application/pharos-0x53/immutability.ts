/**
 * RAKSA — R13.3: shared runtime immutability primitive
 *
 * ── WHY THIS MODULE EXISTS ──────────────────────────────────────────────
 * R13.2 introduced a recursive immutability walk inside `submission.ts` to seal
 * `SubmissionEvidence`. R13.3 needs the SAME guarantee on a second surface — the
 * `VerifiedSender` returned by `verifySenderFromEnvelope` /
 * `verifySenderFromTransaction` — and the R13.3 brief forbids standing up a
 * second, independent immutability implementation.
 *
 * The walk could not simply be imported from `submission.ts`, because that would
 * create an import cycle:
 *
 *     submission.ts -> policy-evaluation.ts -> sender-recovery.ts -> submission.ts
 *
 * So the walker lives here, in a leaf module that imports nothing from the
 * adapter. Both `submission.ts` and `sender-recovery.ts` import it. There is
 * exactly ONE immutability implementation in the codebase.
 *
 * ── WHAT THE DATA ACTUALLY IS (checked at runtime, not assumed) ─────────
 * The structures this walk protects (`NativeSponsoredTransaction`,
 * `VerifiedSender`, `PolicyValidationResult`) contain NO byte arrays.
 * `RawBytes`, `Hex`, `Address` and `Digest32` are all viem STRING types, and
 * every protocol integer is a `bigint`. So the mutable surface is exactly plain
 * objects plus arrays — no `Uint8Array`, no `Buffer`, no `ArrayBuffer`.
 *
 * That distinction is load-bearing: `Object.freeze(new Uint8Array([1, 2, 3]))`
 * THROWS ("Cannot freeze array buffer views with elements"), so a naive
 * "freeze everything" walk would be incorrect as well as fragile.
 *
 * ── THE CLASSIFICATION (explicit; nothing is silently ignored) ──────────
 *   primitive (string/number/boolean/bigint/undefined/symbol)
 *       -> inherently immutable, nothing to freeze;
 *   array
 *       -> recurse every element, then freeze the array;
 *   plain object (prototype is `Object.prototype` or `null`)
 *       -> recurse every own enumerable value, then freeze the object;
 *   anything else (typed array, ArrayBuffer, Map, Set, Date, class instance,
 *   function, or a proxy that refuses `preventExtensions`)
 *       -> `ImmutabilityError` naming the exact path. NOT skipped and NOT
 *          silently replaced by a copy, because either would report an
 *          immutability guarantee this module cannot actually make.
 *
 * ── FAIL CLOSED, NEVER SILENTLY DEGRADE ─────────────────────────────────
 * Every caller converts an `ImmutabilityError` into a fail-closed result. No
 * caller may treat a failed seal as success, and no caller lets the throw escape
 * as an unhandled exception.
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
 * Recursively freeze a value.
 *
 * Bottom-up: children are frozen before their parent, so a partially frozen
 * structure is never observable as "frozen parent, mutable child".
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
  /* Cycles cannot occur in decoded transactions, verified senders or engine
   * verdicts; guarded anyway so the walk is total rather than relying on that. */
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
 * In place, deliberately: freezing changes property ATTRIBUTES, never values, so
 * canonical encoding is unaffected and object identity is preserved for callers
 * that compare references.
 *
 * Idempotent: re-running over an already-frozen structure is a no-op walk.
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
