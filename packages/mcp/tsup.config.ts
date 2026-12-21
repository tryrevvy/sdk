import path from 'node:path';
import { defineConfig, type Options } from 'tsup';

/** tsup's esbuild plugin type (esbuild itself is tsup's dependency, not this package's). */
type Plugin = NonNullable<Options['esbuildPlugins']>[number];

/**
 * zod exposes every message locale on its namespace object, which esbuild cannot shake (about 360 KB). The server never
 * switches zod's language and zod registers English itself, so the locale list is cut to English.
 */
const zodEnglishOnly: Plugin = {
  name: 'zod-english-only',
  setup(build) {
    build.onResolve({ filter: /\/locales\/index\.js$/ }, (args) =>
      args.importer.includes('/zod/')
        ? { path: path.join(args.resolveDir, args.path), namespace: 'zod-english-only' }
        : undefined,
    );
    build.onLoad({ filter: /^/, namespace: 'zod-english-only' }, (args) => ({
      contents: "export { default as en } from './en.js';",
      resolveDir: path.dirname(args.path),
      loader: 'js',
    }));
  },
};

/**
 * One self-contained file: the MCP SDK, the Revvy SDK, viem and zod are all inlined, so `npx` installs nothing but this
 * package and a version pin freezes everything that runs. Only Node's built-in modules stay outside.
 */
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  dts: false,
  // no source maps: they would carry the source of the bundled private code
  sourcemap: false,
  clean: true,
  splitting: false,
  noExternal: [/.*/],
  esbuildPlugins: [zodEnglishOnly],
  banner: {
    // the bin shebang, and a `require` for the CommonJS code inside the bundle that loads Node built-ins
    js: "#!/usr/bin/env node\nimport { createRequire as __revvyCreateRequire } from 'node:module';\nconst require = __revvyCreateRequire(import.meta.url);",
  },
});
