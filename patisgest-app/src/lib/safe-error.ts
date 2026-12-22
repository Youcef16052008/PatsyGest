export function logIgnoredError(scope: string, error: unknown): void {
  if (
    typeof process !== "undefined" &&
    process.env.NODE_ENV === "development" &&
    typeof console !== "undefined" &&
    typeof console.debug === "function"
  ) {
    console.debug(`[patisgest:${scope}]`, error);
  }
}
