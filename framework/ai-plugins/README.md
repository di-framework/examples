# Agent plugins example

Exercises [`@di-framework/ai-utils`](../../../packages/di-framework-ai-utils) plugin
discovery against the published [`@di-framework/plugin`](https://www.npmjs.com/package/@di-framework/plugin)
bundle, then electively starts its stdio MCP server.

The official plugin ships:

- `plugin.json` — `di-framework` manifest at the package root
- `mcp_config.json` — the `di-framework` server via `node ${pluginDir}/dist/bin/cli.js serve`
- `skills/di-framework/` and `skills/principled-engineering/` — nested skill trees
- `rules/AGENTS.md` — framework conventions

No API keys are required. Local MCP tools such as `di_scaffold_provider` and
`di_validate_tokens` run in-process over stdio; `di_search_docs` calls the public
docs search HTTP API.

```ts
import { loadOfficialPluginCatalog, connectOfficialPluginMcp } from './main.ts';

const catalog = loadOfficialPluginCatalog();
const plugin = catalog.plugins[0]!;
const session = await connectOfficialPluginMcp(plugin);
console.log(session.toolNames);
await session.close();
```

## Live run

```bash
bun start
```

That validates `@di-framework/plugin`, expands `${pluginDir}` in `mcp_config.json`,
spawns the MCP server, lists tools, and calls `di_scaffold_provider`.

## Validation findings

The live run prints what `validatePluginCatalog` reported (`catalog: valid|invalid` and one
`finding:` line per diagnostic) and returns it as `catalogValid` and `findings`.

- An error about the plugin itself — manifest, MCP config, hooks, rules, sources — stops the run
  before anything is spawned (`blockingDiagnostics`).
- A finding about a skill's content (`skill-*`) is reported but does not stop the run: the example
  starts the MCP server from the plugin manifest and never reads a skill's resources. An agent
  that loads the skills should treat the catalog as invalid.

`@di-framework/plugin` 1.1.3 has one such finding, so the run prints `catalog: invalid`:

```text
finding: error skill-resource-outside-directory: Resource resolves outside the skill directory: …/skills/principled-engineering/SKILL.md
```

Its `di-framework` skill links to the sibling `principled-engineering` skill by a relative path
that leaves the skill directory. Tracked in
[di-framework/agent-plugin#21](https://github.com/di-framework/agent-plugin/issues/21); the test
suite accepts exactly this finding and nothing else.

See the [package README](../../../packages/di-framework-ai-utils/README.md#plugins).
