# DSH compatibility evidence

Declaration in `package.json`:

```json
"engines": { "node": ">=22.18.0", "dsh": ">=0.4.0-rc.2 <0.5.0" },
"dsh": {
  "compatibility": {
    "dshReleases": { "0.4.0-rc.2": "compatible" },
    "dshOperations": {
      "0.4.0-rc.2": {
        "install": "passed", "start": "passed",
        "uninstall": "passed", "rollback": "passed"
      }
    }
  }
}
```

Only `0.4.0-rc.2` is declared, because that is the version actually exercised.
Earlier `0.2.1-rc.2` is no longer in the declared range; its compatibility was
not re-tested against this release.

## Environment

- macOS (arm64), DeepSeek Harness **0.4.0-rc.2** (runtime `getVersion` and the
  installed CLI both report `0.4.0-rc.2`), Electron 44.11.5 / Node 24.22.3.
- Runtime artifacts: `lib/` is committed to this repository (88 files, 984 KiB),
  so the fixed commit's tree contains `lib/index.js` and `lib/index.d.ts`.
- Disposable profiles were created under a temporary `DSH_HOME`; the real
  `~/.dsh` was not written to. Bundled pnpm 11.28.5 was used through the
  installed DSH CLI.
- **Windows CI:** GitHub Actions `windows-latest`, Node 24. Install, typecheck,
  the full test suite, build and the entry-point import all pass. Run:
  https://github.com/fangchenghao/dsh-web-search/actions/runs/52894216889
  (the matrix also runs on macOS and Ubuntu). This is a CI environment, not a
  claim about every Windows terminal or proxy client.

## install — passed

```sh
export DSH_HOME=$(mktemp -d)/dsh-home
dsh plugin --profile e2e add link:/path/to/dsh-web-search
dsh --profile e2e --dump-config | grep -n 'web-search-bing'
# 447:- id: web-search-bing
node -e "import(process.env.DSH_HOME + '/profiles/e2e/node_modules/@fffangchenghao/dsh-web-search/lib/index.js').then(m => console.log(m.name, m.inject))"
# dsh-web-search ["web"]
```

The entry appears in the composed tree (`id: web-search-bing`, name
`@fffangchenghao/dsh-web-search`), and the package's runtime entry resolves and
exports `name`/`inject`/`Config`. DSH 0.4 accepts the declared `engines.dsh`
range; the old `>=0.2.1-rc.2 <0.3.0` declaration was rejected by DSH 0.4.

## start — passed

1. **Real DSH 0.4 headless boot, disposable profile.** The plugin mounts and
   `web_tools` is available after the optional `tools` service arrives. A model
   call through `web_tools` with `action: "engine_test"` returned:

   ```
   Engine test (DeepSeek Harness): 1 OK, 0 failed.
   - anysearch: OK (3762ms, 1 result(s)) — DeepSeek Harness | Explore the limits of intelligence
   ```

   With `searchProvider: bing` and `fetchProvider: http-proxy` selected in the
   profile, `web_search` returned 8 sources, `web_fetch` fetched
   `https://example.com/`, and `web_tools` actions `read_page`, `search_many`,
   `advanced_search` and `research` all completed through DSH 0.4's real tool
   registry and output-schema validation.

2. **Real DSH 0.4 web profile, disposable profile.** `dsh web --no-open --port 0`
   served the browser UI. The Plugins page showed **Web Search v0.25.0** as
   running, its Settings page rendered all configuration sections, and the
   Settings **Test engines** button completed through the loopback bridge
   (`5 / 8` engines OK on that run). The page was loaded and inspected in
   headless Chrome with no plugin console errors.

3. **Composed tree.** `dsh --profile e2e --dump-config` contains the entry above
   without error.

## uninstall — passed

```sh
dsh plugin --profile e2e remove @fffangchenghao/dsh-web-search
dsh --profile e2e --dump-config | grep -c 'web-search-bing'
# 0
```

## rollback — passed

Re-installing the same local path restores the identical composed tree:

```sh
dsh plugin --profile e2e add link:/path/to/dsh-web-search
dsh --profile e2e --dump-config > after.yml
diff before.yml after.yml   # no differences
```

## Limits of this evidence

- Only `0.4.0-rc.2` was exercised. Later 0.4.x releases and older 0.2/0.3 lines
  are not claimed by this evidence.
- The desktop start evidence is a real web-profile mount and browser check, but
  it is not a scripted installation/rollback matrix on three operating systems.
- `start` covers host boot, plugin mount, tool registration, settings rendering
  and live engine tests; it does not assert every possible proxy or network
  environment.
