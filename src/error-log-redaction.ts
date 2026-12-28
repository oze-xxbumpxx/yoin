const knownErrorNames = new Set([
  "AggregateError",
  "APIError",
  "DrizzleQueryError",
  "Error",
  "EvalError",
  "GroupError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);

type ErrorConsole = {
  error: (...args: unknown[]) => void;
};

const installed = new WeakSet<object>();

/** 例外のnameは既知の種類だけに絞る。message、cause、params、stackは返さない。 */
export function errorKind(error: unknown): string {
  try {
    if ((typeof error !== "object" || error === null) && typeof error !== "function") return "Error";
    const constructorName = (error as { constructor?: unknown }).constructor;
    if (typeof constructorName === "function") {
      const className = (constructorName as { name?: unknown }).name;
      if (typeof className === "string" && className !== "Error" && knownErrorNames.has(className)) return className;
    }
    const name = (error as { name?: unknown }).name;
    return typeof name === "string" && knownErrorNames.has(name) ? name : "Error";
  } catch {
    return "Error";
  }
}

function isErrorLike(value: unknown): boolean {
  return value instanceof Error ||
    (typeof value === "object" && value !== null && ("message" in value || "cause" in value || "stack" in value));
}

export function redactConsoleErrorArgs(args: readonly unknown[]): unknown[] {
  return args.map((value) => isErrorLike(value) ? `unhandled_error:${errorKind(value)}` : value);
}

export function installErrorLogRedaction(target: ErrorConsole = console): void {
  if (installed.has(target)) return;
  const original = target.error;
  target.error = (...args: unknown[]) => {
    original.apply(target, redactConsoleErrorArgs(args));
  };
  installed.add(target);
}
