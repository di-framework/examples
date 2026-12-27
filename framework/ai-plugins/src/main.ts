import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  type AgentPlugin,
  type AgentPluginMcpServer,
  loadPluginDirectory,
  type PluginCatalogDiagnostic,
  type PluginValidationResult,
  resolvePluginPackageDirectories,
  validatePluginCatalog,
} from '@di-framework/ai-utils';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export const exampleRoot = join(import.meta.dir, '..');
export const OFFICIAL_PLUGIN_PACKAGE = '@di-framework/plugin';
/** The stdio MCP server the official plugin declares in its `mcp_config.json`. */
export const OFFICIAL_MCP_SERVER = 'di-framework';

/** Expand `${pluginDir}` placeholders used by the official plugin mcp_config.json. */
export function expandPluginDirPlaceholders(value: string, pluginDir: string): string {
  return value.split('${pluginDir}').join(pluginDir);
}

/** Resolve stdio command + args for one plugin MCP server entry. */
export function resolvePluginMcpStdioLaunch(
  plugin: AgentPlugin,
  serverName: string,
): {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: Record<string, string>;
} {
  const server = plugin.mcpConfig?.mcpServers[serverName];
  if (server == null) {
    throw new Error(`Plugin "${plugin.name}" has no MCP server named "${serverName}"`);
  }
  return resolveMcpStdioLaunch(server, plugin.basePath);
}

export function resolveMcpStdioLaunch(
  server: AgentPluginMcpServer,
  pluginDir: string,
): {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: Record<string, string>;
} {
  if (server.command == null || server.command.trim() === '') {
    throw new Error('MCP server entry requires a stdio command');
  }
  const args = (server.args ?? []).map((arg) => expandPluginDirPlaceholders(arg, pluginDir));
  const cwd = server.cwd == null ? undefined : expandPluginDirPlaceholders(server.cwd, pluginDir);
  return {
    command: expandPluginDirPlaceholders(server.command, pluginDir),
    args,
    cwd,
    env: server.env == null ? undefined : { ...server.env },
  };
}

/** Discover and validate the published {@link OFFICIAL_PLUGIN_PACKAGE}. */
export function loadOfficialPluginCatalog(workspace = exampleRoot) {
  return validatePluginCatalog({
    workspace,
    packages: [OFFICIAL_PLUGIN_PACKAGE],
    sourceMode: 'replace',
  });
}

/** Resolve the installed package root and load it as a single plugin bundle. */
export function loadOfficialPlugin(
  workspace = exampleRoot,
  resolveDirs: typeof resolvePluginPackageDirectories = resolvePluginPackageDirectories,
): AgentPlugin {
  const [pluginRoot] = resolveDirs([OFFICIAL_PLUGIN_PACKAGE], workspace);
  if (pluginRoot == null) {
    throw new Error(
      `Could not resolve ${OFFICIAL_PLUGIN_PACKAGE} as a plugin package from ${workspace}`,
    );
  }
  return loadPluginDirectory(pluginRoot);
}

export interface OfficialPluginMcpSession {
  readonly client: Client;
  readonly transport: StdioClientTransport;
  readonly toolNames: readonly string[];
  close(): Promise<void>;
}

/**
 * Elective MCP wiring: spawn the plugin's stdio MCP server and list tools.
 * Uses only the published plugin binary — no API keys required for local tools.
 */
export async function connectOfficialPluginMcp(
  plugin: AgentPlugin = loadOfficialPlugin(),
  serverName = OFFICIAL_MCP_SERVER,
): Promise<OfficialPluginMcpSession> {
  const launch = resolvePluginMcpStdioLaunch(plugin, serverName);
  const transport = new StdioClientTransport({
    command: launch.command,
    args: [...launch.args],
    cwd: launch.cwd,
    env: launch.env,
  });
  const client = new Client({ name: 'ai-plugins-example', version: '0.0.0' });
  await client.connect(transport);
  const listed = await client.listTools();
  const toolNames = listed.tools.map((tool) => tool.name).sort();
  return {
    client,
    transport,
    toolNames,
    async close() {
      await client.close();
    },
  };
}

/**
 * Error findings that stop the live example: anything wrong with the plugin itself (manifest,
 * MCP config, hooks, rules, sources).
 *
 * Findings about a skill's content (`skill-*`) do not stop it. The example starts the MCP server
 * declared by the plugin manifest and never reads a skill's resources, so a skill finding cannot
 * change what runs here. Those findings are still reported: see {@link describeDiagnostic} and
 * {@link LiveExampleResult.findings}.
 */
export function blockingDiagnostics(
  catalog: Pick<PluginValidationResult, 'diagnostics'>,
): PluginCatalogDiagnostic[] {
  return catalog.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'error' && !diagnostic.code.startsWith('skill-'),
  );
}

export function describeDiagnostic(diagnostic: PluginCatalogDiagnostic): string {
  return `${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`;
}

export interface LiveExampleResult {
  /** What `validatePluginCatalog` said about the plugin; `false` when {@link findings} has errors. */
  readonly catalogValid: boolean;
  /** Every validation finding, including the ones that did not stop the run. */
  readonly findings: readonly string[];
  readonly pluginName: string;
  readonly skillNames: readonly string[];
  readonly ruleNames: readonly string[];
  readonly mcpServers: readonly string[];
  readonly toolNames: readonly string[];
  readonly scaffoldPreview: string;
}

export function listPluginSkillNames(plugin: AgentPlugin): string[] {
  if (plugin.skillsDirectory == null) return [];
  try {
    return readdirSync(plugin.skillsDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Validate the official plugin, connect its MCP, and call the keyless
 * {@code di_scaffold_provider} tool. Fails closed on {@link blockingDiagnostics}; every other
 * finding is returned in the result.
 */
export async function runLiveExample(
  connect: typeof connectOfficialPluginMcp = connectOfficialPluginMcp,
  loadCatalog: typeof loadOfficialPluginCatalog = loadOfficialPluginCatalog,
): Promise<LiveExampleResult> {
  const catalog = loadCatalog();
  const blocking = blockingDiagnostics(catalog);
  if (blocking.length > 0) {
    throw new Error(blocking.map((d) => d.message).join('\n'));
  }
  const plugin = catalog.plugins[0];
  if (plugin == null) {
    throw new Error(`Expected ${OFFICIAL_PLUGIN_PACKAGE} in the validated catalog`);
  }

  const session = await connect(plugin);
  try {
    const scaffold = await session.client.callTool({
      name: 'di_scaffold_provider',
      arguments: { serviceName: 'GreetingService', lifecycle: 'Singleton' },
    });
    const scaffoldPreview = JSON.stringify(scaffold.content ?? scaffold, null, 2);
    return {
      catalogValid: catalog.valid,
      findings: catalog.diagnostics.map(describeDiagnostic),
      pluginName: plugin.name,
      skillNames: listPluginSkillNames(plugin),
      ruleNames: plugin.rules.map((rule) => rule.name),
      mcpServers: Object.keys(plugin.mcpConfig?.mcpServers ?? {}),
      toolNames: session.toolNames,
      scaffoldPreview,
    };
  } finally {
    await session.close();
  }
}

/** CLI main gate — {@code isMain} and {@code live} are injectable for tests. */
export async function runAiPluginsMain(
  isMain = import.meta.main,
  live: () => Promise<LiveExampleResult> = runLiveExample,
): Promise<void> {
  if (!isMain) return;
  const result = await live();
  console.log(`plugin: ${result.pluginName}`);
  console.log(`catalog: ${result.catalogValid ? 'valid' : 'invalid'}`);
  for (const finding of result.findings) console.log(`finding: ${finding}`);
  console.log(`skills: ${result.skillNames.join(', ') || '(none)'}`);
  console.log(`rules: ${result.ruleNames.join(', ') || '(none)'}`);
  console.log(`mcp: ${result.mcpServers.join(', ') || '(none)'}`);
  console.log(`tools: ${result.toolNames.join(', ') || '(none)'}`);
  console.log(result.scaffoldPreview);
}

await runAiPluginsMain();
