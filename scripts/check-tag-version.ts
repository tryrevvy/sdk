/**
 * A release tag must name exactly the version in its package's package.json: `sdk-v1.2.3` releases `@tryrevvy/sdk`
 * 1.2.3, `mcp-v1.2.3` releases `@tryrevvy/mcp` 1.2.3, and `skills-v1.2.3` releases the agent skill 1.2.3. A mismatch
 * would publish one version under another's tag, so the release stops.
 *
 * Runs with plain Node (type stripping, no dependencies), in the main repository and in the public SDK repository:
 *   node check-tag-version.ts <tag> [repository root]
 * On success it prints `key=value` lines (target, package, dir, version) for `$GITHUB_OUTPUT`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TaggedPackage {
  /** the tag prefix */
  target: 'sdk' | 'mcp' | 'skills';
  /** the package name the tag releases */
  name: string;
  /** the package directory, from the repository root */
  dir: string;
  version: string;
}

const PACKAGES: Record<TaggedPackage['target'], { name: string; dir: string }> = {
  sdk: { name: '@tryrevvy/sdk', dir: 'packages/sdk' },
  mcp: { name: '@tryrevvy/mcp', dir: 'packages/mcp' },
  skills: { name: '@revvy/skill', dir: 'packages/skill' },
};

const TAG = /^(sdk|mcp|skills)-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/** The package and version `tag` releases; throws for a tag that is not a release tag. */
export function parseReleaseTag(tag: string): TaggedPackage {
  const m = TAG.exec(tag);
  if (!m) {
    throw new Error(
      `"${tag}" is not a release tag: use sdk-v<version>, mcp-v<version> or skills-v<version> (for example sdk-v0.1.0)`,
    );
  }
  const target = m[1] as TaggedPackage['target'];
  return { target, ...PACKAGES[target], version: m[2] as string };
}

/** The tagged package, after checking that its package.json under `root` has the tag's name and version. */
export function checkTagVersion(tag: string, root: string): TaggedPackage {
  const tagged = parseReleaseTag(tag);
  const file = path.join(root, tagged.dir, 'package.json');
  let manifest: { name?: unknown; version?: unknown };
  try {
    manifest = JSON.parse(readFileSync(file, 'utf8')) as { name?: unknown; version?: unknown };
  } catch (e) {
    throw new Error(`cannot read ${tagged.dir}/package.json: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (manifest.name !== tagged.name) {
    throw new Error(`${tagged.dir}/package.json is ${String(manifest.name)}, not ${tagged.name}`);
  }
  if (manifest.version !== tagged.version) {
    throw new Error(
      `tag ${tag} names version ${tagged.version}, but ${tagged.dir}/package.json is at ${String(manifest.version)}: bump the package or fix the tag`,
    );
  }
  return tagged;
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [tag = process.env.GITHUB_REF_NAME ?? '', root = process.cwd()] = process.argv.slice(2);
  try {
    const t = checkTagVersion(tag, root);
    process.stdout.write(`target=${t.target}\npackage=${t.name}\ndir=${t.dir}\nversion=${t.version}\n`);
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }
}
