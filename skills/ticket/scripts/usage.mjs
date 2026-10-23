// Native usage snapshots must cover only this ticket's work in the current session.
export function normalizeUsage(raw, harness) {
  const source = raw?.usage || raw;
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("Expected a usage object");
  const count = (key, fallback = 0) => {
    const value = source[key] ?? fallback;
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid token count: ${key}`);
    return value;
  };
  if (source.input_tokens == null || source.output_tokens == null) throw new Error("Usage needs input_tokens and output_tokens");
  const claude = /claude/i.test(harness || "");
  const cached = count(claude ? "cache_read_input_tokens" : "cached_input_tokens");
  const cacheWrite = claude ? count("cache_creation_input_tokens") : 0;
  const input = count("input_tokens") + (claude ? cached + cacheWrite : 0);
  const output = count("output_tokens");
  if (!Number.isSafeInteger(input + output) || cached > input) throw new Error("Invalid token total");
  return { input, output, cached, cacheWrite, total: input + output };
}
