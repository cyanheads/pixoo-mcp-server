# pixoo-mcp-server - Directory Structure

Generated on: 2026-12-27 16:06:37

```text
pixoo-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 1.0.x/
│   ├── 1.1.x/
│   ├── 1.2.x/
│   ├── 1.3.x/
│   ├── 1.4.x/
│   ├── 1.5.x/
│   ├── 1.6.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build-page-runtime.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── find-node-imports.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── pixoo-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   ├── prompts/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       ├── pixoo-design-guide.resource.ts
│   │   │       ├── pixoo-device-status.resource.ts
│   │   │       ├── pixoo-icons.resource.ts
│   │   │       └── pixoo-themes.resource.ts
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── pixoo-compose-scene.tool.ts
│   │       │   ├── pixoo-control-device.tool.ts
│   │       │   ├── pixoo-design-brief.tool.ts
│   │       │   ├── pixoo-discover-devices.tool.ts
│   │       │   ├── pixoo-display-text.tool.ts
│   │       │   ├── pixoo-list-clock-faces.tool.ts
│   │       │   ├── pixoo-overlay-text.tool.ts
│   │       │   ├── pixoo-push-image.tool.ts
│   │       │   ├── pixoo-render-html.tool.ts
│   │       │   └── pixoo-run-device-tool.tool.ts
│   │       ├── asset-source-schema.ts
│   │       ├── device-push.ts
│   │       ├── device-state.ts
│   │       └── finish-schema.ts
│   ├── renderer/
│   │   ├── finish.ts
│   │   ├── icon-draw.ts
│   │   ├── icons.ts
│   │   ├── keyframes.ts
│   │   ├── load-frames.ts
│   │   ├── page-runtime.ts
│   │   ├── page-scripts.ts
│   │   ├── preview.ts
│   │   ├── remote-image.ts
│   │   ├── scene-image.ts
│   │   ├── scene-renderer.ts
│   │   ├── text-engine.ts
│   │   ├── themes.ts
│   │   ├── validate-icons.ts
│   │   └── virtual-clock.ts
│   ├── services/
│   │   ├── browser/
│   │   │   ├── browser-renderer.ts
│   │   │   └── cdp-pipe.ts
│   │   └── pixoo/
│   │       ├── clock-catalog.ts
│   │       ├── device-action.ts
│   │       ├── device-client.ts
│   │       ├── device-settings.ts
│   │       ├── discovery.ts
│   │       ├── gif-host.ts
│   │       └── pixoo-service.ts
│   └── index.ts
├── tests/
│   ├── browser/
│   │   ├── helpers/
│   │   │   ├── browser-under-test.ts
│   │   │   ├── canaries.ts
│   │   │   ├── net-log.ts
│   │   │   ├── pipe-child.mjs
│   │   │   └── require-test-browser.ts
│   │   ├── capture.test.ts
│   │   ├── isolation.test.ts
│   │   ├── lifecycle.test.ts
│   │   ├── page-runtime.test.ts
│   │   ├── pipe-transport.test.ts
│   │   ├── render-html.test.ts
│   │   ├── storage-and-concurrency.test.ts
│   │   ├── timeouts-and-crashes.test.ts
│   │   └── virtual-clock.test.ts
│   ├── config/
│   │   └── server-config.test.ts
│   ├── helpers/
│   │   ├── canvas-ink.ts
│   │   ├── commonmark.ts
│   │   ├── device-failure.ts
│   │   ├── expect-forwarded-recovery.ts
│   │   ├── fake-browser-renderer.ts
│   │   ├── free-port.ts
│   │   ├── image-sources.ts
│   │   ├── list-extra.ts
│   │   ├── prototype-color-names.ts
│   │   ├── trickle-body.ts
│   │   └── zod-object-nodes.ts
│   ├── prompts/
│   ├── renderer/
│   │   ├── browser-safe-imports.test.ts
│   │   ├── finish.test.ts
│   │   ├── icons.test.ts
│   │   ├── keyframes.test.ts
│   │   ├── page-runtime.test.ts
│   │   ├── page-scripts.test.ts
│   │   ├── preview.test.ts
│   │   ├── remote-image.test.ts
│   │   ├── scene-renderer.test.ts
│   │   ├── text-engine.test.ts
│   │   ├── themes.test.ts
│   │   └── virtual-clock.test.ts
│   ├── resources/
│   │   ├── pixoo-design-guide.resource.test.ts
│   │   ├── pixoo-device-status.resource.test.ts
│   │   ├── pixoo-icons.resource.test.ts
│   │   └── pixoo-themes.resource.test.ts
│   ├── scripts/
│   │   └── agent-doc-entry.test.ts
│   ├── services/
│   │   ├── browser/
│   │   │   ├── browser-renderer.discovery.test.ts
│   │   │   ├── browser-renderer.test.ts
│   │   │   ├── cdp-pipe.test.ts
│   │   │   └── fake-cdp-endpoint.ts
│   │   └── pixoo/
│   │       ├── gif-host.test.ts
│   │       ├── hardware.test.ts
│   │       └── pixoo-service.test.ts
│   ├── setup/
│   │   └── isolate-tmpdir.ts
│   ├── tools/
│   │   ├── device-commands.test.ts
│   │   ├── pixoo-compose-scene.input-schema.test.ts
│   │   ├── pixoo-compose-scene.tool.test.ts
│   │   ├── pixoo-control-device.tool.test.ts
│   │   ├── pixoo-design-brief.tool.test.ts
│   │   ├── pixoo-discover-devices.tool.test.ts
│   │   ├── pixoo-display-text.input-schema.test.ts
│   │   ├── pixoo-display-text.tool.test.ts
│   │   ├── pixoo-list-clock-faces.tool.test.ts
│   │   ├── pixoo-overlay-text.tool.test.ts
│   │   ├── pixoo-push-image.tool.test.ts
│   │   ├── pixoo-render-html.tool.test.ts
│   │   ├── pixoo-run-device-tool.tool.test.ts
│   │   ├── push-tools.post-push.test.ts
│   │   ├── scene-animation.test.ts
│   │   └── scene-icons.test.ts
│   ├── index.html-flag.test.ts
│   └── index.session-mode.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.page-runtime.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
