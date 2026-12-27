import { expect, spyOn, test } from 'bun:test';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { AgentPlugin, PluginCatalogDiagnostic } from '@di-framework/ai-utils';
import {
  blockingDiagnostics,
  describeDiagnostic,
  expandPluginDirPlaceholders,
  listPluginSkillNames,
  loadOfficialPlugin,
  loadOfficialPluginCatalog,
  OFFICIAL_MCP_SERVER,
  OFFICIAL_PLUGIN_PACKAGE,
  resolveMcpStdioLaunch,
  resolvePluginMcpStdioLaunch,
  runAiPluginsMain,
  runLiveExample,
} from './main.ts';

function stubPlugin(overrides: Partial<AgentPlugin> = {}): AgentPlugin {
  return {
    name: 'di-framework',
    basePath: '/tmp/plugin',
    manifestPath: '/tmp/plugin/plugin.json',
    rules: [],
    ...overrides,
  };
}

function finding(overrides: Partial<PluginCatalogDiagnostic> = {}): PluginCatalogDiagnostic {
  return {
    code: 'plugin-manifest-invalid',
    severity: 'error',
    message: 'bad plugin',
    path: '/p',
    source: { path: '/p' },
    ...overrides,
  };
}

/**
 * The one finding the published plugin is known to have: its `di-framework` skill links to the
 * sibling `principled-engineering` skill, which is outside the skill's own directory.
 * https://github.com/di-framework/agent-plugin/issues/21
 */
function isKnownUpstreamFinding(diagnostic: PluginCatalogDiagnostic): boolean {
  return (
    diagnostic.code === 'skill-resource-outside-directory' &&
    diagnostic.path === join(officialPluginRoot, 'skills', 'principled-engineering', 'SKILL.md')
  );
}

const require = createRequire(join(import.meta.dir, '..', 'package.json'));
const officialPluginRoot = dirname(require.resolve(`${OFFICIAL_PLUGIN_PACKAGE}/package.json`));

test('resolvePluginPackageDirectories finds the published root plugin.json package', () => {
  const plugin = loadOfficialPlugin();
  expect(plugin.name).toBe('di-framework');
  expect(plugin.basePath).toBe(officialPluginRoot);
  expect(plugin.skillsDirectory).toBe(join(officialPluginRoot, 'skills'));
  expect(plugin.rules.map((rule) => rule.name)).toContain('AGENTS');
  expect(Object.keys(plugin.mcpConfig?.mcpServers ?? {})).toEqual([OFFICIAL_MCP_SERVER]);
});

test('validatePluginCatalog discovers the official plugin via packages', () => {
  const catalog = loadOfficialPluginCatalog();
  expect(catalog.plugins.map((plugin) => plugin.name)).toEqual(['di-framework']);
  const errors = catalog.diagnostics.filter((d) => d.severity === 'error');
  // Nothing is wrong with the plugin beyond the tracked upstream finding, and the catalog is
  // reported valid exactly when that finding is gone.
  expect(errors.filter((d) => !isKnownUpstreamFinding(d))).toEqual([]);
  expect(catalog.valid).toBe(errors.length === 0);
  expect(blockingDiagnostics(catalog)).toEqual([]);
});

test('only findings about the plugin itself block the live example', () => {
  const manifest = finding();
  const skill = finding({
    code: 'skill-resource-outside-directory',
    message: 'Resource resolves outside the skill directory: /p/skills/b/SKILL.md',
  });
  const warning = finding({ code: 'plugin-shadowed', severity: 'warning', message: 'shadowed' });
  expect(blockingDiagnostics({ diagnostics: [manifest, skill, warning] })).toEqual([manifest]);
  expect(describeDiagnostic(skill)).toBe(
    'error skill-resource-outside-directory: Resource resolves outside the skill directory: /p/skills/b/SKILL.md',
  );
});

test('expands ${pluginDir} placeholders for the official mcp_config.json', () => {
  const plugin = loadOfficialPlugin();
  expect(expandPluginDirPlaceholders('${pluginDir}/dist/index.js', '/tmp/plugin')).toBe(
    '/tmp/plugin/dist/index.js',
  );
  const launch = resolvePluginMcpStdioLaunch(plugin, OFFICIAL_MCP_SERVER);
  expect(launch.command).toBe('node');
  expect(launch.args).toEqual([join(plugin.basePath, 'dist', 'bin', 'cli.js'), 'serve']);
  expect(() => resolvePluginMcpStdioLaunch(plugin, 'missing')).toThrow(/no MCP server named/);
  expect(() => resolveMcpStdioLaunch({}, plugin.basePath)).toThrow(/requires a stdio command/);
  expect(() => resolveMcpStdioLaunch({ command: '   ' }, plugin.basePath)).toThrow(
    /requires a stdio command/,
  );
  expect(
    resolveMcpStdioLaunch(
      {
        command: 'node',
        args: ['${pluginDir}/server.js'],
        cwd: '${pluginDir}',
        env: { A: '1' },
      },
      '/tmp/plugin',
    ),
  ).toEqual({
    command: 'node',
    args: ['/tmp/plugin/server.js'],
    cwd: '/tmp/plugin',
    env: { A: '1' },
  });
});

test('loadOfficialPlugin fails when package resolution returns no roots', () => {
  expect(() => loadOfficialPlugin(join(import.meta.dir, '..'), () => [])).toThrow(
    /Could not resolve @di-framework\/plugin/,
  );
});

test('listPluginSkillNames handles missing and unreadable skills directories', () => {
  expect(listPluginSkillNames(stubPlugin())).toEqual([]);
  expect(listPluginSkillNames(stubPlugin({ skillsDirectory: '/no/such/skills-dir' }))).toEqual([]);
  expect(listPluginSkillNames(loadOfficialPlugin())).toEqual([
    'di-framework',
    'principled-engineering',
  ]);
});

test('runLiveExample fails closed on invalid or empty catalogs', async () => {
  await expect(
    runLiveExample(
      async () => {
        throw new Error('should not connect');
      },
      () => ({
        valid: false,
        plugins: [],
        diagnostics: [finding()],
      }),
    ),
  ).rejects.toThrow(/bad plugin/);

  await expect(
    runLiveExample(
      async () => {
        throw new Error('should not connect');
      },
      () => ({
        valid: true,
        plugins: [],
        diagnostics: [],
      }),
    ),
  ).rejects.toThrow(/Expected @di-framework\/plugin/);
});

test('CLI main gate is a no-op when isMain is false', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runAiPluginsMain(false);
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

test('CLI main gate prints a live result when isMain is true', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runAiPluginsMain(true, async () => ({
      catalogValid: false,
      findings: ['error skill-resource-missing: gone'],
      pluginName: 'di-framework',
      skillNames: [],
      ruleNames: [],
      mcpServers: [],
      toolNames: [],
      scaffoldPreview: '{"ok":true}',
    }));
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes('(none)'))).toBe(true);
    expect(lines).toContain('catalog: invalid');
    expect(lines).toContain('finding: error skill-resource-missing: gone');
  } finally {
    log.mockRestore();
  }
});

test('runLiveExample connects the official MCP and calls di_scaffold_provider', async () => {
  const result = await runLiveExample();
  expect(result.pluginName).toBe('di-framework');
  expect(result.mcpServers).toEqual([OFFICIAL_MCP_SERVER]);
  // The live run reports exactly what validation found; it does not swallow findings.
  const catalog = loadOfficialPluginCatalog();
  expect(result.catalogValid).toBe(catalog.valid);
  expect(result.findings).toEqual(catalog.diagnostics.map(describeDiagnostic));
  expect(result.skillNames).toEqual(['di-framework', 'principled-engineering']);
  expect(result.toolNames).toContain('di_scaffold_provider');
  expect(result.toolNames).toContain('di_search_docs');
  expect(result.toolNames).toContain('di_validate_tokens');
  expect(result.scaffoldPreview.length).toBeGreaterThan(20);
  expect(result.scaffoldPreview).toMatch(/GreetingService|interface|provider/i);
}, 60_000);
