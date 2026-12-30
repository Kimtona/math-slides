import path from 'node:path';
import ts from 'typescript';

/** JSON Schema of a .mslides file, made from the types of the app (src/model/types.ts), so the two cannot drift apart. */
export function makeSchema(root) {
  const file = path.join(root, 'src/model/types.ts');
  const program = ts.createProgram([file], { strict: true, target: ts.ScriptTarget.ES2022 }), checker = program.getTypeChecker(), source = program.getSourceFile(file);
  const $defs = {}, started = new Set(), is = (t, flag) => (t.flags & flag) !== 0, F = ts.TypeFlags;

  const objectOf = (t) => {
    const properties = {}, required = [];
    for (const p of t.getProperties()) {
      const description = ts.displayPartsToString(p.getDocumentationComment(checker));
      properties[p.name] = { ...convert(checker.getTypeOfSymbolAtLocation(p, source)), ...(description ? { description } : {}) };
      if (!(p.flags & ts.SymbolFlags.Optional)) required.push(p.name);
    }
    const index = t.getStringIndexType();
    return { type: 'object', properties, ...(required.length ? { required } : {}), ...(index ? { additionalProperties: convert(index) } : {}) };
  };
  function convert(t) {
    if (is(t, F.Any) || is(t, F.Unknown)) return {};
    if (t.isStringLiteral() || t.isNumberLiteral()) return { const: t.value };
    if (is(t, F.BooleanLiteral)) return { const: checker.typeToString(t) === 'true' };
    if (is(t, F.String)) return { type: 'string' };
    if (is(t, F.Number)) return { type: 'number' };
    if (is(t, F.Boolean)) return { type: 'boolean' };
    if (is(t, F.Null)) return { type: 'null' };
    if (t.isUnion()) {
      const parts = t.types.filter((x) => !is(x, F.Undefined)).map(convert);
      if (parts.length === 1) return parts[0];
      return parts.every((x) => 'const' in x) ? { enum: parts.map((x) => x.const) } : { anyOf: parts };
    }
    if (checker.isArrayType(t)) return { type: 'array', items: convert(checker.getTypeArguments(t)[0]) };
    const name = t.aliasSymbol?.name ?? t.symbol?.name;
    if (!name || name === '__type' || !t.symbol?.declarations?.some((d) => d.getSourceFile() === source)) return objectOf(t);
    if (!started.has(name)) { started.add(name); $defs[name] = objectOf(t); }
    return { $ref: `#/$defs/${name}` };
  }
  const typeOf = (name) => convert(checker.getTypeAtLocation(source.statements.find((s) => ts.isInterfaceDeclaration(s) && s.name.text === name)));
  const deck = typeOf('Deck'), asset = typeOf('Asset');
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'MathSlides .mslides, format version 1', type: 'object', required: ['format', 'version', 'deck', 'assets'],
    properties: { format: { const: 'mathslides' }, version: { const: 1 }, deck, assets: { type: 'object', additionalProperties: asset } }, $defs,
  };
}
