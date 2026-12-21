import path from 'node:path';
import { defineConfig, type Options } from 'tsup';

/** tsup's esbuild plugin type (esbuild itself is tsup's dependency, not this package's). */
type Plugin = NonNullable<Options['esbuildPlugins']>[number];

/**
 * `@revvy/shared` is bundled into the SDK (it is private: consumers never install it). Its package does not declare
 * itself free of side effects, so this marks its modules as such: the modules the SDK does not reach are left out.
 */
const sharedWithoutSideEffects: Plugin = {
  name: 'shared-without-side-effects',
  setup(build) {
    build.onResolve({ filter: /^/ }, async (args) => {
      if (args.pluginData?.resolving) return undefined;
      const fromShared = args.importer.includes('/packages/shared/');
      if (args.path !== '@revvy/shared' && !fromShared) return undefined;
      const resolved = await build.resolve(args.path, {
        kind: args.kind,
        importer: args.importer,
        resolveDir: args.resolveDir,
        pluginData: { resolving: true },
      });
      if (resolved.errors.length > 0 || resolved.external) return resolved;
      // only Revvy's own shared code: its dependencies keep their own declarations
      return resolved.path.includes('/packages/shared/') ? { ...resolved, sideEffects: false } : resolved;
    });
  },
};

/**
 * zod exposes every message locale on its namespace object, which esbuild cannot shake (about 360 KB). The SDK never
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

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  // no source maps: they would carry the source of the bundled private code
  sourcemap: false,
  clean: true,
  target: 'es2022',
  platform: 'neutral',
  // viem is the one runtime dependency (a peer); everything else, `@revvy/shared` included, is bundled
  external: ['viem', /^viem\//],
  noExternal: ['@revvy/shared', 'zod', 'ox', 'canonicalize'],
  esbuildPlugins: [sharedWithoutSideEffects, zodEnglishOnly],
});
