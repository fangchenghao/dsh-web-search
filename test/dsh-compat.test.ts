import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apply } from '../src/index.ts';

interface RegisteredTool {
  name: string;
  parameters?: { properties?: Record<string, unknown> };
  execute: (args: unknown, exec: { signal?: AbortSignal }) => Promise<unknown>;
}

test('the package declares compatibility with the current DSH 0.4 line', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    engines?: { dsh?: string };
  };
  assert.equal(pkg.engines?.dsh, '>=0.4.0-rc.2 <0.5.0');
});

test('DSH 0.4: tool registration waits for the optional tools service', () => {
  const providers: unknown[] = [];
  const injected: Array<{ deps: string[]; callback: (context: Record<string, unknown>) => unknown }> = [];
  let toolsGetterCalls = 0;
  const ctx = {
    web: {
      registerSearchProvider: (provider: unknown) => { providers.push(provider); return () => undefined; },
      registerFetchProvider: () => () => undefined,
    },
    get: (name: string) => (name === 'tools' ? undefined : undefined),
    get tools(): never {
      toolsGetterCalls += 1;
      throw new Error('cannot get property "tools" without inject');
    },
    inject: (deps: string[], callback: (context: Record<string, unknown>) => unknown) => {
      injected.push({ deps, callback });
    },
    effect: (fn: () => unknown) => fn(),
  };

  apply(ctx, { cachePersist: false, toolSurface: 'unified' });
  assert.equal(providers.length, 1, 'the search provider mounts immediately');
  assert.equal(toolsGetterCalls, 1, 'the unavailable optional service is probed once');

  const toolsInjection = injected.find((entry) => entry.deps.includes('tools'));
  assert.ok(toolsInjection, 'the plugin must defer tool registration through ctx.inject');
  const registered = new Map<string, RegisteredTool>();
  const registry = {
    register(definition: RegisteredTool) {
      registered.set(definition.name, definition);
      return () => undefined;
    },
  };
  toolsInjection.callback({ tools: registry, effect: (fn: () => unknown) => fn() });
  assert.ok(registered.has('web_tools'), 'web_tools is registered once the service arrives');
  assert.equal(registered.get('web_tools')?.parameters?.properties?.action?.enum?.length, 8);
});
