# Codex Session Trajectory

Follow a prompt through model responses, tool calls, and results in the right sidebar of Codex Desktop. Select an event to inspect its details, or **⌥ Option-click** on macOS or **Alt-click** on other platforms to see what a field means.

![Timeline and event inspector for a sample Codex session](docs/trajectory.png)

The plugin runs locally as an MCP App inside Codex. It reads the current conversation’s local log without a separate HTTP server or API key. The interface includes Russian labels, which this guide describes in English. Both screenshots use synthetic data.

## Quick start

You’ll need Codex Desktop with [Thread Entrypoint](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#thread-entrypoint) support, a Codex CLI version that includes `codex plugin`, and Node.js 24 with Zstandard support. Make sure Codex Desktop can find `node` on its `PATH`. Building from source also requires npm.

### Migrate an existing installation

Skip this section for a fresh install. If you installed Codex Session Explorer, remove its old registration before rebuilding in the same directory. The new plugin has a different ID and requires a full restart of Codex Desktop. The **Apply** button cannot change the registration.

Close the old panel and run these commands in the profile you used to install it. They keep your logs and copy your saved panel sizes and token display preference only if the new settings file does not already exist.

```sh
home_dir="${CODEX_HOME:-$HOME/.codex}"
if [ -f "$home_dir/session-explorer-layout.json" ]; then
  cp -pn "$home_dir/session-explorer-layout.json" "$home_dir/session-trajectory-layout.json"
fi
codex plugin remove codex-session-explorer@session-explorer-local
codex plugin marketplace remove session-explorer-local
```

Continue with the build and installation below. If you have a prebuilt package, make sure it contains `plugins/codex-session-trajectory`.

### Build from source

If you already have a complete `build` directory, skip to [installation](#install-the-plugin). Otherwise, clone the repository or use your existing checkout.

```sh
git clone https://github.com/SwCake1/codex-session-trajectory.git
cd codex-session-trajectory
```

From the repository root, install dependencies and build the plugin.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
```

The build creates a local marketplace in `build`, including the hidden file `.agents/plugins/marketplace.json` and the self-contained plugin in `plugins/codex-session-trajectory`. If you move the build, include hidden files. The source directory `plugin/` contains only the package template.

### Install the plugin

The plugin ID is `codex-session-trajectory@session-trajectory-local`. If you have the previous release installed, [migrate your installation](#migrate-an-existing-installation) first.

**These commands add the marketplace and enable the plugin in your active Codex profile.** Keep the `build` directory accessible at the path you register.

```sh
codex plugin marketplace add "$PWD/build"
codex plugin add codex-session-trajectory@session-trajectory-local
```

Quit Codex Desktop completely and reopen it. Open a conversation, then choose **+ → More tools… → Plugins and MCPs → Codex Session Trajectory** in the right sidebar. Menu labels vary by client version. The plugin registers a single entry point inside a conversation. Opening it requires no prompt or model call.

If Codex omits the thread ID or the plugin can’t find the log, enter the full UUID of a local conversation. You can copy it from the conversation link. The plugin accepts neither file paths nor partial IDs and never falls back to the most recently active session.

To troubleshoot installation, check `codex plugin list --marketplace session-trajectory-local --json` and `node --version`. If you’re upgrading from a version without an **Apply** button, restart Codex once.

### Update during development

If you’ve already installed `codex-session-trajectory@session-trajectory-local`, run `npm run deploy:local` from the repository root. This builds the project and replaces the cached build of plugin version 0.1.0 under `CODEX_HOME`. If you’ve already built and tested the project, run `node scripts/deploy.mjs` instead. Running `npm run build` alone leaves the installed version unchanged.

With a session open, the panel checks the build ID every 10 seconds and whenever you return to the tab. When an update is available, click **Apply** to reload the log, interface, and event parser. The panel keeps the selected event if it can match the record. It also retains the active tab, search, collapsed groups, and zoom level in memory. The **↻** button refreshes session data.

The local launcher in `dist/server.mjs` keeps the MCP connection open. The app-only tool `trajectory_build` returns build information and, after you click **Apply**, sends the UI code in chunks. The build bundles the interface, styles, and history reader in a single `dist/release.json` file that the installer replaces atomically.

Install only builds you trust. The plugin never executes log contents as code. Restart Codex after changing the launcher or tool registration. If you change the manifest or MCP configuration, reinstall the package from the local marketplace.

### Uninstall

Remove the plugin and its marketplace from the active profile with these commands. Your session logs stay in place.

```sh
codex plugin remove codex-session-trajectory@session-trajectory-local
codex plugin marketplace remove session-trajectory-local
```

## Explore a conversation

Click **Session** to see the thread ID, available models, client and Git metadata, and usage counters. The header shows the last model recorded in the log. Times use your local time zone. Click a timestamp in the inspector to switch to Unix time in milliseconds.

### Navigate the timeline

- **Input** shows input and system events, **Model** shows model activity, and **Tools** shows tool calls. Click a marker to jump to its event. Drag across the timeline to keep only events that overlap the selected range. Errors have a distinct color and an icon in the event list.
- **Zoom and scroll.** Pinch on a trackpad to zoom around the pointer from 1× to 128×. Swipe horizontally with two fingers to pan. With a mouse, hold Ctrl or ⌘ and scroll to zoom, or scroll normally to pan. Use **+** and **−** on the right and click the zoom value to reset. When the timeline has focus, press **+**, **−**, or **0**.
- The **clock button** beside the zoom controls switches between elapsed time, including pauses, and evenly spaced operations. When the clock is highlighted, a single timestamp without a duration appears as a point. Turn it off to see entries without timestamps. Switching modes clears the selected range.

### Organize events below the timeline

- **Turns** collapses all turns. Use the arrow beside a turn to collapse it individually. **Subcalls** hides nested calls when the log explicitly identifies their parent. Collapsing a group preserves the inspector selection. To hide all tool calls, clear **Tools** and **MCP** in the **Types** menu.
- Each conversation opens with related records grouped into events. The number on the layers icon shows how many log records make up an event. Hover over the icon to see line numbers and types for the first 12 records. Enable **Raw** in the toolbar below the timeline to see each record separately, including duplicates. Switching modes preserves the selection, scroll position, search, and filters.

### Filter and search

The **Types** menu beside **Raw** filters both the list and the timeline. Choose **Clear all**, then select the categories you want. Expand **Tools**, **MCP**, or **Other events** to filter by name. Counts show all loaded events before filtering. **Select all** restores every type while preserving the search query and time range.

The selected range appears beside search as local times or positions on the sequential timeline. Click it to remove the range and keep your query. Use **×** inside the search field to clear just the query. The number in the field counts matching events.

Press **/** to focus search. Separate terms with spaces to require every condition. Search covers event summaries across the entire loaded history, including collapsed groups.

| Query | Matches |
| --- | --- |
| `tool:exec_command duration:>1s` | Calls to `exec_command` that took longer than one second |
| `type:mcp` | MCP calls across all servers |
| `type:mcp tool:xcode.` | Calls to the Xcode MCP server |
| `status:error` | Errors |
| `turn:2` | Events in the second turn |
| `type:assistant` | Assistant messages |
| `model:gpt` | Events whose model name matches `gpt` |

Use `<` or `>` with `ms`, `s`, or `m` to compare durations.

### Inspect an event

Use **↑ / ↓** to move the selection. Click an event to open the inspector on the right, or at the bottom in a narrow panel. Drag the divider to resize it. The plugin remembers the side width and bottom height separately across conversations. Double-click the divider to reset the current layout. Press **Esc** to dismiss a hint, clear the search or time range, then close the inspector.

Depending on the event, the inspector offers **Summary / Preview / Raw / Source** or **Summary / Payload / Result / Schema / Timing**. It opens **Preview** by default and remembers your last tab across events. If that tab is unavailable, it temporarily shows **Summary**.

**Source** lists the file, line number, record ordinal when available, and event type. For tool calls, the sources appear at the bottom of **Summary**. Click **↻** to reread the log.

### Automated reviews, settings, and environment

Each recognized record appears as one row. Unrecognized formats stay under **Other events**. Check **Raw** and **Source** for the original fields and line number, subject to the usual length limits and redactions.

- **Automated review** (`type:review`) covers only `raw_response_completed` records with a model and parent turn in `guardian`. **Preview** shows the response ID, error details, and the review’s own token usage. The plugin does not add these tokens to the session total a second time. A completed review alone does not imply approval.
- **Settings** (`type:settings`) compares consecutive `thread_settings_applied` snapshots. Filter for the initial snapshot, changes, or repeats in **Types**. **Preview** shows changed values in a before-and-after table.
- **Environment** (`type:environment`) includes full `world_state` snapshots and updates. An update may match several subtypes. Selecting any matching subtype shows the row once, so subtype counts can add up to more than the number of events.
- **Additional tools** under **Environment** lists `additional_tools` declarations. Expand the group and a tool in **Preview** to see its description and schema. Declarations do not count as calls.

### Tool calls and context compaction

For recognized tools, the event list shows the command without its default shell wrapper, changed filenames, an image name, a search query, a repository path, or an agent task. Icons distinguish reads, edits, searches, commands, images, subagents, and waits.

The `+ / −` counts show lines added and removed in a patch. They appear only when the log has data for every file. Call status appears separately. Unrecognized formats keep their original preview. Search also checks the original preview text. Open the inspector for arguments and results.

**Context compaction** marks the boundary between history windows. The window number comes from `window_number`. The arrow compares input tokens for the nearest recorded requests before and after compaction. The percentage shows the change relative to the first request. The requests can belong to different turns and include different inputs, so this figure cannot tell you exactly how many tokens compaction saved.

The comparison uses `usage` and `last_token_usage`. It excludes cumulative totals, repeated snapshots with the same total, and empty resets. A dash indicates missing data.

**Preview** and **Summary** show exact counts, cache hit rate, and the number of items in `replacement_history` when available. **Preview** renders the summary as Markdown and skips the standard introduction when recognized. Click **`</>`** to see the full text, including the introduction. The **Compaction complete** confirmation remains a separate event with its own source.

### Match an event to its log records

Select an event and enable **Raw** in the toolbar. The list shows records in the order the plugin read them, with each record’s physical line number and type, such as `#11 event_msg / exec_command_end`. The timeline uses each record’s own timestamp. The **Raw** tab in the inspector shows the selected record’s JSON with the usual length limits and redactions. **Source** shows the file and line number. Line numbers can repeat across segments.

Search for `#11` or `type:exec_command_end` in either mode. With **Raw** off, the results show the event containing the matching record. Tool name, status, and duration filters apply to the whole call. When you turn **Raw** on again, the list remembers which record you selected within the event.

The **Events** counter shows the number of event rows in the current mode before filtering on the left and the total number of records read on the right. It excludes turn headers. The **Calls** counter counts a call and its result once in either mode. Switching modes uses the same snapshot. Refresh the panel to load new records.

### Preview messages and attachments

For **image_view** and **view_image** calls, **Preview** automatically loads the current local file from the path in the log. Click the thumbnail to enlarge it. The same format, size, and location limits apply as for `local_image`.

For messages, reasoning summaries, and compaction summaries, **Preview** renders Markdown using the bundled [react-markdown](https://github.com/remarkjs/react-markdown), [remark-gfm](https://github.com/remarkjs/remark-gfm), and [rehype-highlight](https://github.com/rehypejs/rehype-highlight) libraries. The panel never executes embedded code or HTML. HTTP(S) links open through the host app when clicked. Markdown images appear as captions. Click **`</>`** to switch between formatted and source text. The copy button copies your selection. With no selection, it copies the entire preview, including metadata blocks.

When a message uses the Codex Desktop `Files mentioned by the user` template, the list shows the prompt and a paperclip with the file count. If a message contains only verified images, the list shows their filenames. The parser checks the structure, names, paths, and associated blocks. It preserves the original text for unfamiliar formats. **Summary** shows the prompt and attachments. **Raw** and **Source** expose the underlying records and their locations.

Codex Desktop can log a message with attachments in two formats. The panel combines them into one row and shows the embedded image when both records belong to the same turn and have identical text, including file descriptions and any `Referenced chats with Codex` section. Only image resize notices may appear between them. These notices remain separate context events. **Source** lists both message records.

The panel loads embedded PNG, JPEG, WebP, and GIF images from `input_image` in chunks when you open **Preview**. Click a thumbnail to enlarge it and press **Esc** to close it.

If the log contains only `local_image`, click **Show file from disk** to load the current file. It must be inside your home directory, no larger than 12 MiB, and have no symbolic or hard links. The file may have changed or disappeared since the session. The app-only tool `trajectory_preview_image` accepts a snapshot ID, event ID, and attachment index. The plugin never opens paths found in Markdown or plain text.

### Get help in context

Hold **Option** or **Alt** and click an event, number, JSON field, timeline track, tab heading, or toggle to see its explanation. This gesture suppresses the control’s usual action. For a focused control, try **?**, **Alt + Enter**, or **F1** if the host forwards the shortcut. The book icon opens general help.

![Contextual help in a narrow panel with synthetic data](docs/explain.png)

Explanations come from a [local reference](src/ui/help.tsx). Unknown fields get a general explanation and a link to the protocol. The plugin explains what the record means without analyzing or sending conversation text. Clicking a documentation link passes a fixed public URL to the host. The URL never includes IDs, conversation text, search queries, or field values. If your client can’t open the link, copy the URL.

## How to read the numbers

In the **Tokens** row, the blue background groups input tokens (↓) with the cache read ratio. Output tokens (↑) appear separately. Click the row to see uncached input, cached input, and the cache hit percentage. On narrow panels, this breakdown replaces the totals. Click again to return to the summary. The panel remembers your choice across conversations. Cache writes appear in the details when the log records them.

The header, turns, and usage rows abbreviate thousands, millions, and billions as K, M, and B. Hover over a value or open the details for the exact count.

- **Input** includes cached tokens. The expanded header’s incoming token count and the inspector’s uncached count both equal total input minus cache reads.
- **Output** includes reasoning tokens.
- **Cache hit** is the percentage of all input tokens read from cache.
- **Cache×** is the ratio of cached input to uncached input.

The plugin calculates both cache metrics before rounding. A dash indicates missing data or a zero denominator.

| Metric | Source and limitations |
| --- | --- |
| Duration | Uses the recorded duration when available, otherwise the difference between two confirmed timestamps. A dash indicates no measurement. Parallel operations can overlap. |
| Time to first token | Uses only `time_to_first_token_ms` from a completed turn. The timeline leaves gaps where model timing is unknown. |
| Session tokens | Uses the latest available `thread_token_usage` or `total_token_usage`. Input already includes cached tokens and output includes reasoning. |
| Turn tokens | Uses `turn_token_usage` or the difference between available cumulative snapshots, marked Δ. Missing events can cause the difference to include extra operations. If the counter drops, the plugin skips the calculation for that turn. |
| Request tokens | Uses `usage` or `last_token_usage`. The plugin does not assign request tokens to individual tools. |
| Status | Uses an explicit status, exit code, or error signal. A response with no indication of success is labeled **Response received**. An unmatched call without a status remains undetermined. |

## Architecture

1. **Launch.** The [manifest](plugin/.codex-plugin/plugin.json) and [MCP configuration](plugin/.mcp.json) start a local Node.js process over stdio. The [server](src/server/main.ts) registers `open_session_trajectory` with no arguments, `ui.visibility = ["app"]`, and `openai/ui.entrypoints = [{type: "thread"}]`. It serves the UI at `ui://codex-session-trajectory/viewer.html` with MIME type `text/html;profile=mcp-app`.
2. **Find the session.** The plugin reads `_meta.thread_id` or `_meta.threadId` from the current call. If they conflict, it asks you to choose the session. The [file reader](src/server/files.ts) verifies the full ID in the `session_meta` header and reads `rollout-*.jsonl` and `.jsonl.zst` files from `sessions/` and `archived_sessions/` under `CODEX_HOME` (default `~/.codex`). For segmented histories, it uses `history_base`, the record number, and the byte boundary in the decompressed stream. If an earlier segment is missing, the panel marks the visible history as incomplete.
3. **Build the event list.** The [event parser](src/server/project.ts) combines `event_msg`, `response_item`, `turn_context`, `token_usage_record`, and `item_started` / `item_completed` records. It pairs calls with results by ID and identifies turns from explicit boundaries, IDs, and available messages. Summaries and details are separate. Each snapshot has a random key valid only within its MCP process.
4. **Display the data.** The [interface](src/ui/main.tsx) uses React, TanStack Virtual, and an [SVG timeline](src/ui/Timeline.tsx). The [MCP Apps adapter](src/ui/bridge.ts) handles the handshake, results, and theme changes. The viewer tools are app-only. They return data to the component in `_meta.trajectory`, leave `content` empty, and omit `structuredContent`. The server assembles a single HTML document from the JavaScript and CSS in the [installed build](scripts/build.mjs).

### MCP tools

All six tools are private to the panel. Only `open_session_trajectory` appears as a thread entry point.

| Tool | Purpose |
| --- | --- |
| `open_session_trajectory` | Open the conversation identified by the host. |
| `trajectory_read_session` | Load or refresh a session by its full UUID. |
| `trajectory_inspect_event` | Fetch details for an event in a snapshot. |
| `trajectory_preview_image` | Read a chunk of an image attached to an event. |
| `trajectory_save_layout` | Save panel dimensions and the token display preference. |
| `trajectory_build` | Check the installed build and fetch UI updates. |

## Privacy and limits

**Session logs may contain commands, personal data, file paths, and secrets.** Even a short preview or a clipboard copy can expose them. **Raw** shows a formatted, length-limited view that omits base instructions, encrypted fragments, and hidden reasoning. Other sensitive information may still be visible. Attachments transfer only when the panel requests them for a specific event.

### Local storage and access

- The plugin reads logs without modifying them. It uses no HTTP requests, ChatGPT API calls, databases, telemetry, or remote resources. Help works offline. The component’s content security policy blocks network requests. The plugin never runs commands from the log.
- `trajectory_save_layout` saves inspector width, height, and the token breakdown preference to `$CODEX_HOME/session-trajectory-layout.json` (default `~/.codex/session-trajectory-layout.json`).
- When you open a session, the plugin lists filenames and checks file attributes. It reads contents only for the selected ID and referenced segments. If several files match, it prefers the most recently modified one. It excludes linked files and paths outside the allowed roots. It never scans the contents of all conversations in the background.
- Cloud-only conversations, temporary sessions without local logs, and missing segments are unavailable. A conversation visible in Codex may have no local file. Support for current-thread metadata depends on the client.

### History and display limits

| Resource | Limit |
| --- | --- |
| History | 96 MiB, 100,000 lines, and 64 segments |
| Single log line | 16 MiB |
| Directory entries examined | 100,000 |
| Snapshots retained per MCP process | 3 |
| Detail field | 24,000 characters |
| Raw view | 32,000 characters |

On open or refresh, the server returns all event summaries in one response. It loads details and images on demand. Refresh the panel if the server has evicted your snapshot. Truncated text ends with an ellipsis.

Search and the timeline cover the entire loaded history, subject to the type filter. For conversations with more than 320 events, the list opens at the end. Use **↻** to see new activity in a running session.

Log formats change over time. Older logs may lack turn boundaries or links between events. A tool schema is available only if the log includes its definition. Child agent sessions do not contribute to the parent’s statistics. You can inspect unfamiliar events in **Raw**.

## Testing

```sh
npm run build
npm test
npm run test:ui
npm run test:codex
```

- `npm test` runs Vitest against [synthetic records](tests/fixture.ts). It covers log reading, Zstandard, archived sessions, file links, segment boundaries, out-of-order results, zero and missing values, privacy, and token accounting.
- `npm run test:ui` starts the built MCP process with a temporary `CODEX_HOME`. A simulated host in an isolated iframe checks that long histories load in full. It also tests initialization, event selection, folding, search, range selection, help, themes, manual ID entry, data refresh, and two build updates without a restart. The test blocks all page network requests. It requires an installed Chromium or Chrome. Set `CHROMIUM_PATH` if needed. Screenshots go to `test-output/`. Run `MCP_ONLY=1 npm run test:ui` to test the transport without a browser.
- `npm run test:codex` creates temporary `HOME` and `CODEX_HOME` directories, installs the local package in an isolated Codex CLI profile, and checks that `mcpServerStatus/list` discovers the `thread` entry point. It removes the profile afterward without opening your conversations.
- `npm run check` runs the build, Vitest, and browser tests. `npm start` starts only the stdio server for an MCP client and waits for protocol messages on stdin.

The host simulation and CLI checks can’t verify the menu interaction in Codex Desktop. After installation, check that the plugin appears in the right sidebar, that the full ID under **Session** matches the current conversation, and that **Option-click** opens help. If the host intercepts the shortcut, try a keyboard alternative.

## References

- [OpenAI MCP Extensions](https://developers.openai.com/plugins/build/extensions) and [local plugins](https://developers.openai.com/plugins/deploy/desktop-only)
- [Codex storage format](https://github.com/openai/codex/blob/main/codex-rs/history/src/rollout_payload.rs) and [protocol](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/protocol.rs)
- [Codex Trajectory — Native Viewer](https://github.com/icesixgod/codex-trajectory/blob/main/docs/native-viewer.md) and [Interface](https://github.com/icesixgod/codex-trajectory/blob/main/docs/interface.md)
- [DeepSeek Harness Trajectory](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/client/ui-trajectory) and [MIT attribution](plugin/ATTRIBUTION.md)
