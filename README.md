# @particle-academy/fancy-heuristics-js

[![Fancified](art/fancified.svg)](https://particle.academy)

Zero-dependency **browser collector SDK** for [Fancy
Heuristics](https://github.com/Particle-Academy/fancy-heuristics). It records
human **and** agent activity as named events (`ui.view`, `ui.activate`,
`engage.time`, `engage.scroll`, `agent.act`, …) and ships them to a
`fancy-heuristics` ingestion endpoint via `navigator.sendBeacon`.

- **Zero runtime dependencies.**
- Labels come from the **activated control only**: react-fancy's
  `data-react-fancy-*` handles, `data-*` part and instance handles, and the
  control's accessible name. A container's text is never used.
- Correct pageviews on **single-page apps** (History API, Navigation API,
  Inertia), with the route and the page title as separate fields.
- Optional peer `@particle-academy/fancy-auto-common` — when present, agent /
  flow activity is recorded as `agent.act`, never as a click.
- Ships **ESM + CJS + a minified IIFE global** (`window.FancyHeuristics`) for
  `<script>`-tag embed, plus a `./react` hook.

Needs `particle-academy/fancy-heuristics` **0.6 or newer** to store the v2
fields. An older server still stores views, clicks, scroll and time under
their v1 kinds and drops agent events.

<!-- fancy-agents-note:start -->
> **For agents.** This package is listed on the Fancy MCP catalog server at
> `https://ui.particle.academy/mcp` (streamable HTTP, no API key; MCP id `fancy-ui`),
> with install commands and docs, alongside the rest of the kit. How an agent
> installs and uses this package is in [AGENTS.md](https://github.com/Particle-Academy/fancy-heuristics-js/blob/main/AGENTS.md).
<!-- fancy-agents-note:end -->

## Install

```bash
npm install @particle-academy/fancy-heuristics-js
```

## Quick start (module)

```ts
import { createCollector } from "@particle-academy/fancy-heuristics-js";

const collector = createCollector({
  siteKey: "YOUR_SITE_KEY",
  endpoint: "https://your-host/heuristics", // /collect is appended on flush
  // Denied by default: without a grant nothing is collected.
  consent: () => hasAnalyticsConsent(),
  // Laravel + Inertia: share the route from HandleInertiaRequests.
  route: () => ({ name: page.props.route?.name, pattern: page.props.route?.uri }),
});
collector.start();
// collector.setConsent(true)  when the visitor agrees; false withdraws at once.
// collector.view()            only if you turn off automatic SPA detection.
// collector.stop()            flushes remaining events + detaches listeners.
```

What `start()` records (the `analytics` tier):

| Event | When |
|---|---|
| `ui.view` | On start and on every single-page navigation (`pushState`, `popstate`, the Navigation API, `inertia:navigate`). `replaceState` on the same URL and repeats within 500 ms count once. Carries `route` and `title`. |
| `ui.activate` | A click, with `target: { component, part?, instance?, role?, name? }`. |
| `engage.time` | Active time per view: the tab is visible **and** there was input in the last 30 s. Sent on navigation, on hide, on `pagehide` and every 15 s. |
| `engage.scroll` | Scroll milestones 25, 50, 75, 90, 100, each once per view. |
| `agent.act` | Agent activity, with the verb in `props.action`. |
| `pointer.sample` | Pointer heatmap samples. **Research tier only** (`collect: "research"`). |

### How a click is resolved

1. The closest interactive control (`button`, `a[href]`, form fields,
   `summary`, ARIA control roles). Nothing further up is used.
2. `component` from `data-react-fancy-<x>` (`button`, `streaming-audio`, …);
   `"none"` when unmarked.
3. `part` from `data-<x>-control` / `data-<x>-part`, e.g. StreamingAudio's
   `data-streaming-control="play"`.
4. `instance` from `data-heuristics-id`, `data-fancy-id` or `id`, **inside the
   component only**. `data-testid` is not used.
5. `name` from `aria-label`, then `aria-labelledby`, then the control's own
   text if 60 characters or fewer, then `title`. Whitespace is collapsed.
   Form values are never read. `labels: "none"` turns names off.

So a click on the radio's Play button records
`{ component: "streaming-audio", part: "play", instance: "site-radio-player", role: "button", name: "Play" }`.

### Options

| Option | Default | Meaning |
|---|---|---|
| `siteKey` | — (required) | Identifies the site to the endpoint. |
| `endpoint` | — (required) | Base URL; `/collect` is appended on flush. |
| `collect` | `"analytics"` | `"essential"` (only `track()` / `view()`), `"analytics"`, or `"research"` (adds pointer samples). |
| `track` | from `collect` | Per-signal override: `{ pageview, dwell, click, scroll, pointer, agent }`. |
| `consent` | **denied** | `true` / `"granted"` or a callback returning `true` grants it. Anything else (including leaving it out) attaches nothing and sends nothing until `setConsent(true)`, with one development-only warning. |
| `route` | none | `() => ({ name?, pattern? })` for the current location. |
| `redactPaths` | `true` | Redact event paths, route patterns and referrer paths. A function replaces the rule; `false` disables redaction. |
| `excludePaths` | `[]` | Exact paths or prefixes ending in `*`, such as `/reset-password/*`. Collection sends nothing on an excluded page, including buffered retries. |
| `title` | `document.title` | `() => string` for the current view. Bounded to 120 characters. |
| `labels` | `"control"` | `"none"` records no accessible names. |
| `spa` | `true` | Detect single-page navigations. |
| `viewDelayMs` | `50` | Wait after a navigation before reading the title. |
| `idleMs` | `30000` | Input gap after which active time stops. |
| `engageEmitMs` | `15000` | How often an open view sends its active time. |
| `flushMs` | `1500` | Batch flush window. |
| `pointerThrottleMs` | `120` | Pointer-sample throttle (research tier). |
| `scrollThrottleMs` | `200` | Scroll-sample throttle. |

## `<script>`-tag embed

### Address privacy

By default, `redactPath` replaces secret-looking path segments with `:token`.
It recognizes telling words such as `reset-password`, encoded variants, email
addresses and random-looking values. Ordinary names retain their spelling;
route placeholders remain readable. `redactUrl` also removes the referrer's
query string, fragment and credentials. Both functions are exported.

The rule applies to every event family and host route pattern. Navigation
compares the real pathname, so two distinct token pages still count as two
views. A throwing policy drops the affected event; a referrer policy failure
drops its batch. Neither sends a raw fallback.

`redactPaths: path => yourPolicy(path)` replaces the rule for paths, route
patterns and the path component of referrers. `redactPaths: false` restores raw
address fields. `excludePaths: ["/reset-password/*", "/private/*"]` suppresses
all collector requests on those pages, checked again for every send/retry after
SPA navigation. Matching ignores case and trailing slashes and checks both raw
and decoded paths/patterns. `/reset-password/*` also covers `/reset-password`
itself. Without `*`, the whole path must match. An excluded referrer retains only
its origin, for any host, even with redaction off or a custom function.

Random codes made only of lower-case letters, or shorter than 12 characters,
look like ordinary names unless a telling word comes before them. Use
`excludePaths` for such addresses. This rule does not inspect titles, host
metadata or arbitrary custom properties. Set `Referrer-Policy: no-referrer` on
sensitive pages: payload redaction cannot change the browser's Referer headers
on script loads, links or beacons.

The script form accepts `data-redact-paths="false"` and
`data-exclude-paths="/reset-password/*, /private/*"`. The browser global omits
the optional agent-bus import; npm imports retain the optional bus.

```html
<script
  src="https://unpkg.com/@particle-academy/fancy-heuristics-js/dist/fancy-heuristics.global.min.js"
  data-site="YOUR_SITE_KEY"
  data-endpoint="https://your-host/heuristics"
  data-track="pageview,click,scroll,dwell,agent"></script>
```

The bundle auto-initialises off its own `data-*` attributes. `data-site` and
`data-endpoint` are required; omitting `data-track` uses the `analytics` tier.
The global also exposes `FancyHeuristics.createCollector({...})`.

## React

```tsx
import { useHeuristics } from "@particle-academy/fancy-heuristics-js/react";

function App() {
  useHeuristics({ siteKey: "YOUR_SITE_KEY", endpoint: "https://your-host/heuristics" });
  return <YourApp />;
}
```

The hook creates + starts a collector for the component's lifetime and stops
(flushing) it on unmount. React is a peer dependency — never bundled.

## Agent activity

If `@particle-academy/fancy-auto-common` resolves at runtime, activity whose
`source` is `"agent"` or `"flow"` becomes `agent.act` (or `engage.time` when it
carries a `dwellMs` meta), with `target.component` from the activity's kind,
`props.action` the verb, and no pointer coordinates. The import is dynamic and
best-effort, so the peer never becomes a hard dependency.

## The wire contract (v2)

```ts
type EventV2 = {
  eventId: string;          // unique per event
  name: string;             // "<domain>.<verb>", registered on the server
  kind: string;             // v1 projection, for servers older than v2
  actor: "human" | "agent";
  path: string;             // pathname only
  ts: number;               // ms epoch
  route?: { name?: string; pattern?: string };
  title?: string;           // ui.view only, ≤ 120
  target?: { component: string; part?: string; instance?: string; role?: string; name?: string };
  props?: Record<string, string | number | boolean>;
  x?: number; y?: number; vw?: number; vh?: number;
  scrollPct?: number; dwellMs?: number;
};
```

Batches POST to `${endpoint}/collect` as:

```json
{ "schemaVersion": 2, "batchId": "…", "siteKey": "…", "sessionId": "…",
  "sentAt": 0, "context": { }, "events": [ ] }
```

`batchId` stays the same when a refused batch is retried, so the server never
stores it twice. `context` rides on the first batch only. `sessionId` is
persisted in `sessionStorage` (generated with `crypto.randomUUID`, falling back
to `crypto.getRandomValues`, then a time+counter id — never `Math.random`).

The v1 builders (`buildPageview`, `buildClick`, …) are still exported for
callers that build v1 events themselves; the server accepts both.

## License

MIT

---

## ⭐ Star Fancy Dev Kit

If this package is useful to you, a quick ⭐ on the repo really helps us build a better kit. Thank you!
