import ts from 'typescript';

/** The browser file: core.ts compiled to ES2020 JavaScript (types removed), with a header. */
export function browserBundle(source) {
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, removeComments: false } });
  return `/*! WHIN-MKT CDP SDK for browsers (M21-02). Generated from packages/cdp-sdk/src/core.ts by pnpm --filter @whin-mkt/cdp-sdk build:browser; do not edit. */\n${outputText}`;
}
