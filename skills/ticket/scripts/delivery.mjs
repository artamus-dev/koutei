const validUrl = url => /^https?:\/\//i.test(url) || /^\/reports\/[A-Za-z0-9][A-Za-z0-9_-]*\.(?:html|md)$/i.test(url);
const validEvidence = e => e && typeof e.label === "string" && e.label.trim() && (e.url === undefined || (typeof e.url === "string" && validUrl(e.url)));
const proof = item => Array.isArray(item?.evidence) && item.evidence.some(e => validEvidence(e));

export function normalizeDelivery(data, previous = []) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return { data, diagnostics: [] };
  const result = { ...data }, diagnostics = [];
  if (Object.hasOwn(data, "acceptance")) {
    let items = data.acceptance;
    if (Array.isArray(items) && items.every(item => typeof item === "string")) {
      items = items.map((text, i) => ({ id: `AC-${i + 1}`, text: text.trim(), status: "pending", evidence: [] }));
    }
    const valid = Array.isArray(items) && items.every(item => item && typeof item === "object" && !Array.isArray(item) &&
      typeof item.id === "string" && item.id.trim() && typeof item.text === "string" && item.text.trim() &&
      ["pending", "passed", "failed"].includes(item.status) && Array.isArray(item.evidence) &&
      item.evidence.every(validEvidence) && (item.status !== "passed" || proof(item))) &&
      new Set(items.map(item => item.id.trim())).size === items.length;
    if (valid) {
      const old = new Map((Array.isArray(previous) ? previous : []).filter(item => item && typeof item.id === "string" && item.id.trim()).map(item => [item.id.trim(), item]));
      result.acceptance = items.map(item => {
        item = { ...item, id: item.id.trim() };
        const prior = old.get(item.id);
        const priorProof = new Set((Array.isArray(prior?.evidence) ? prior.evidence : []).filter(validEvidence).map(e => JSON.stringify([e.label.trim(), e.url ?? ""])));
        const freshEvidence = item.evidence.some(e => !priorProof.has(JSON.stringify([e.label.trim(), e.url ?? ""])));
        return prior && prior.text !== item.text && !freshEvidence ? { ...item, status: "pending", evidence: [] } : item;
      });
    } else { delete result.acceptance; diagnostics.push("acceptance metadata ignored: invalid snapshot"); }
  }
  if (Object.hasOwn(data, "tokenBudget")) {
    const b = data.tokenBudget;
    if (b === null) result.tokenBudget = null;
    else if (b && Number.isSafeInteger(b.limit) && b.limit > 0 && (b.warningPercent === undefined || (Number.isInteger(b.warningPercent) && b.warningPercent >= 1 && b.warningPercent <= 99))) {
      result.tokenBudget = { limit: b.limit, warningPercent: b.warningPercent ?? 80 };
    } else { delete result.tokenBudget; diagnostics.push("tokenBudget metadata ignored: invalid limit or warningPercent"); }
  }
  if (Object.hasOwn(data, "release")) {
    if (data.release === null) result.release = null;
    else if (typeof data.release === "string" && data.release.trim()) result.release = data.release.trim();
    else { delete result.release; diagnostics.push("release metadata ignored: expected a nonempty string or null"); }
  }
  return { data: result, diagnostics };
}
