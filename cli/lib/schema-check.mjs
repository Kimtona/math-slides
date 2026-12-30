/** Checks a value against the part of JSON Schema that data/mslides.schema.json uses (see scripts in cli/build). Returns [{ path, message }]. */
export function checkSchema(schema, value, limit = 20) {
  const out = [];
  const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
  const visit = (s, v, path, report) => {
    if (s.$ref) return visit(schema.$defs[s.$ref.slice('#/$defs/'.length)], v, path, report);
    if ('const' in s) return v === s.const || report(path, `is ${JSON.stringify(v)} instead of ${JSON.stringify(s.const)}`);
    if (s.enum) return s.enum.includes(v) || report(path, `is ${JSON.stringify(v)}; allowed: ${s.enum.map((x) => JSON.stringify(x)).join(', ')}`);
    if (s.anyOf) {
      const tries = s.anyOf.map((option) => { const errors = []; visit(option, v, path, (p, m) => errors.push([p, m])); return errors; });
      if (tries.some((t) => !t.length)) return true;
      // Of several kinds of element, say what is wrong with the one it claims to be.
      const own = tries.filter((t) => !t.some(([p]) => p === `${path}/type`));
      return (own.length === 1 ? own[0] : [[path, `fits none of the allowed forms (${kind(v)})`]]).forEach(([p, m]) => report(p, m));
    }
    if (!s.type) return true;
    if (kind(v) !== s.type || (s.type === 'number' && !Number.isFinite(v))) return report(path, `is ${kind(v)} instead of ${s.type}`);
    if (s.type === 'array') return v.forEach((x, i) => visit(s.items, x, `${path}/${i}`, report));
    if (s.type === 'object') {
      for (const k of s.required ?? []) if (!Object.hasOwn(v, k)) report(path, `has no "${k}"`);
      for (const [k, x] of Object.entries(v)) { const p = s.properties && Object.hasOwn(s.properties, k) ? s.properties[k] : s.additionalProperties; if (p) visit(p, x, `${path}/${k}`, report); }
    }
    return true;
  };
  visit(schema, value, '', (path, message) => { if (out.length < limit) out.push({ path: path || '/', message }); });
  return out;
}
