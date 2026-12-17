/**
 * Offline tests for the keyless JSON and MCP providers. Trimmed responses
 * exercise the wire formats and malformed replies must degrade to no rows.
 *
 * @module dsh-web-search-bing/test/providers
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseExaMcp, parseFirecrawl, parseParallelMcp } from '../src/parsers.ts';
import { HOSTS, search } from '../src/engines.ts';

async function fixture(name: string): Promise<string> {
  return readFile(new URL(`./fixtures/providers/${name}`, import.meta.url), 'utf8');
}

test('the Firecrawl envelope becomes titled, URL-addressable sources', async () => {
  const sources = parseFirecrawl(await fixture('firecrawl-search.json'), 'https://api.firecrawl.dev/v1/search');
  assert.ok(sources.length >= 2);
  for (const source of sources) {
    assert.match(source.url, /^https:\/\//);
    assert.ok((source.title ?? '').length > 0);
    assert.ok((source.snippet ?? '').length > 0);
    assert.ok((source.snippet ?? '').length <= 241);
  }
});

test('a failed or drifted Firecrawl payload is empty, not an exception', () => {
  for (const payload of ['', '{}', '{"success":false}', '{"success":true,"data":"nope"}', 'not json']) {
    assert.deepEqual(parseFirecrawl(payload, 'https://api.firecrawl.dev/v1/search'), []);
  }
});

test('the Exa SSE frame becomes one source per Title/URL block', async () => {
  const payload = await fixture('exa-mcp.txt');
  const sources = parseExaMcp(payload, 'https://mcp.exa.ai/mcp');
  assert.ok(sources.length >= 2);
  assert.match(sources[0]?.url ?? '', /^https:\/\//);
  assert.ok((sources[0]?.title ?? '').length > 0);
  assert.ok((sources[0]?.snippet ?? '').length > 0);
});

test('an Exa answer without data frames, or with junk frames, is empty', () => {
  assert.deepEqual(parseExaMcp('', 'https://mcp.exa.ai/mcp'), []);
  assert.deepEqual(parseExaMcp('event: message\ndata: [DONE]\n\n', 'https://mcp.exa.ai/mcp'), []);
  assert.deepEqual(parseExaMcp('event: message\ndata: {oops}\n\n', 'https://mcp.exa.ai/mcp'), []);
  assert.deepEqual(
    parseExaMcp('data: {"result":{"content":[{"type":"text","text":"no url here"}]}}\n\n', 'https://mcp.exa.ai/mcp'),
    [],
  );
});

test('the providers are registered with the tier their measurement earned', () => {
  const exa = HOSTS.find((entry) => entry.id === 'exa');
  const firecrawl = HOSTS.find((entry) => entry.id === 'firecrawl');
  assert.ok(exa && firecrawl);
  // Exa led the fusion to 0.8071 MRR@8 on the recorded fixtures; Firecrawl
  // diluted it when it led (0.7208) and ships as the fallback/opt-in.
  assert.equal(exa.tier, 'primary');
  assert.equal(firecrawl.tier, 'fallback');
  for (const host of [exa, firecrawl]) {
    assert.equal(host.method, 'POST');
    assert.equal(host.region, host.id === 'exa' ? 'global' : 'both');
    assert.ok(typeof host.body === 'function' && host.body('kubernetes').includes('kubernetes'));
  }
});

const PARALLEL = 'https://search.parallel.ai/mcp';

test('Parallel accepts JSON and multiline SSE, skipping notifications and non-result text', async () => {
  const payload = await fixture('parallel-mcp.json');
  const rows = parseParallelMcp(payload, PARALLEL);
  assert.equal(rows.length, 2);
  assert.match(rows[0]?.title ?? '', /东数西算/);
  assert.equal(rows[0]?.publishedAt, '2022-03-23T12:00:00.000Z');
  assert.match(rows[1]?.url ?? '', /^https:\/\/www\.ndrc\.gov\.cn\//);
  assert.match(rows[1]?.snippet ?? '', /^国家发展改革委/);

  const frame = JSON.parse(payload);
  frame.result.content.unshift({ type: 'text', text: 'Usage note' });
  const event = JSON.stringify(frame, null, 2).split('\n').map((line) => 'data: ' + line).join('\r\n');
  assert.deepEqual(parseParallelMcp('data: {"method":"progress"}\r\n\r\n' + event, PARALLEL), rows);
});

test('Parallel reads mirrored results once and ignores errors, bad links and malformed rows', () => {
  const structuredContent = { results: [
    null, { url: 'javascript:alert(1)' }, { url: '/relative' }, { url: 'bad link' },
    { url: 'https://example.org/doc', excerpts: [null, ' ', 'x'.repeat(400)], publish_date: null },
  ] };
  const content = [{ type: 'text', text: JSON.stringify(structuredContent) }];
  const result = { structuredContent, content };
  const rows = parseParallelMcp(JSON.stringify({ result }), PARALLEL);
  assert.deepEqual(rows, [{ url: 'https://example.org/doc', snippet: 'x'.repeat(239) + '…' }]);
  for (const payload of ['bad json', 'data: [DONE]', '{"result":{"content":1}}',
    JSON.stringify({ result: { ...result, isError: true } }), JSON.stringify({ error: {}, result })]) {
    assert.deepEqual(parseParallelMcp(payload, PARALLEL), []);
  }
});

test('Parallel alone sends a keyless web_search request and honors the domain blocklist', async (t) => {
  const payload = await fixture('parallel-mcp.json');
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const query = '东数西算 八个国家枢纽节点 定位';
  const calls: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(new Request(url, init));
    return new Response(payload);
  });
  const outcome = await search(query, undefined, {
    hostIds: ['parallel'], limit: 8, useProxy: false, blockedDomains: ['china-cic.cn'],
    anysearchApiKey: 'fixture-anysearch', firecrawlApiKey: 'fixture-firecrawl',
  });
  assert.equal(outcome.sources.length, 1);
  assert.match(outcome.sources[0]?.url ?? '', /ndrc\.gov\.cn/);
  assert.equal(calls.length, 1);
  const [request] = calls;
  assert.ok(request);
  assert.equal(request.url, PARALLEL);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('content-type'), 'application/json');
  assert.equal(request.headers.get('accept'), 'application/json, text/event-stream');
  assert.equal(request.headers.get('user-agent'), `dsh-web-search/${version} (+https://github.com/fangchenghao/dsh-web-search)`);
  assert.equal(request.headers.has('authorization'), false);
  assert.equal(request.headers.has('x-api-key'), false);
  const { method, params } = JSON.parse(await request.text());
  assert.equal(method, 'tools/call');
  assert.equal(params.name, 'web_search');
  assert.equal(params.arguments.objective, query);
  assert.deepEqual(params.arguments.search_queries, [query]);
  assert.match(params.arguments.session_id, /^[a-f0-9-]{36}$/);
});

test('Parallel only runs for an explicit selection and an allowed fallback', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    return new Response('', { status: 429 });
  });
  const options = { limit: 8, useProxy: false };
  await search('documentation', undefined, options);
  assert.ok(!calls.includes(PARALLEL));
  const hostIds = ['anysearch', 'parallel'];
  await search('documentation', undefined, { ...options, hostIds, fallbackOn: [] });
  assert.ok(!calls.includes(PARALLEL));
  const outcome = await search('documentation', undefined, { ...options, hostIds, fallbackOn: ['transient'] });
  assert.equal(calls.at(-1), PARALLEL);
  assert.equal(outcome.failureDetails.at(-1)?.code, 'SEARCH_THROTTLED');
});

test('Parallel recovers a throttled AnySearch query and stays idle on success', async (t) => {
  const primary = await readFile(new URL('./fixtures/anysearch.json', import.meta.url), 'utf8');
  const fallback = await fixture('parallel-mcp.json');
  const calls: string[] = [];
  let throttled = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(new URL(url).hostname);
    if (url === PARALLEL) return Response.json(JSON.parse(fallback));
    return throttled ? new Response('', { status: 429 }) : Response.json(JSON.parse(primary));
  });
  const options = { hostIds: ['anysearch', 'parallel'], limit: 8, useProxy: false };
  const normal = await search('postgres logical replication', undefined, options);
  assert.equal(normal.sources.length, 8);
  assert.deepEqual(calls, ['api.anysearch.com']);

  calls.length = 0;
  throttled = true;
  const recovered = await search('东数西算 八个国家枢纽节点 定位', undefined, options);
  assert.deepEqual(calls, ['api.anysearch.com', 'search.parallel.ai']);
  assert.equal(recovered.failureDetails[0]?.code, 'SEARCH_THROTTLED');
  assert.ok(recovered.sources.some((source) => new URL(source.url).hostname === 'www.ndrc.gov.cn'));
});
