# Revvy SDK and MCP

The source of the two npm packages developers use to launch Clanker v5 tokens on Base through
[Revvy](https://revvypad.fun)'s Launch API. Revvy never holds a key: the creator's own wallet signs every launch.

| Package | What it is |
| --- | --- |
| [`@tryrevvy/sdk`](packages/sdk) | TypeScript SDK on viem: prepare a launch, check the prepared transaction on your machine, sign it with your own wallet, and wait until the token is live |
| [`@tryrevvy/mcp`](packages/mcp) | The Revvy MCP: a local stdio server that lets Claude Code, Claude Desktop, Cursor and other MCP hosts launch through the SDK |

The agent skill that teaches an agent the launch steps is in [tryrevvy/skills](https://github.com/tryrevvy/skills).
Developer docs: https://revvypad.fun/docs/developers

## Install

Always pin an exact version:

```bash
npm install @tryrevvy/sdk@0.1.0 viem
```

```bash
claude mcp add --env REVVY_API_KEY=rvy_live_... --transport stdio revvy -- npx -y @tryrevvy/mcp@0.1.0
```

Each package's README has the full guide.

## Provenance

Both packages are published only by [the release workflow](.github/workflows/release.yml) of this repository, on a
GitHub-hosted runner, through npm trusted publishing: there is no npm token, and every version carries a provenance
statement that links it to the commit and the workflow run that built it. Check it before you upgrade:

```bash
npm audit signatures
```

A version of `@tryrevvy/sdk` or `@tryrevvy/mcp` without provenance did not come from here: do not install it.

## Layout

- `packages/sdk`, `packages/mcp`: the two packages.
- `packages/shared`: the part of Revvy's shared code the SDK bundles (the launch call check, the request and answer
  schemas, the deployment record with the launch factories). It is built here and never published on its own.
- `scripts/check-tag-version.ts`: a release tag (`sdk-v<version>`, `mcp-v<version>`) must name the package's version.

Build and test with Node 22.14 or newer and pnpm (the version in `package.json`):

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm check:packages
```

## Contributing

This repository is published from Revvy's main repository at each release, so pull requests here are not merged
directly. Open an issue for a bug or a suggestion. Report a security problem privately through this repository's
Security tab ("Report a vulnerability"), not in a public issue.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
