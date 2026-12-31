# Legal agent

A case research agent built with di-framework. Fill in the facts, walk through a
short workflow, and get a sourced brief.

## Setup

Sign in with Codex (`codex login`). From this directory, install the legal
agent and its terminal UI, then start the agent.

```sh
(cd ../.. && bun install --filter legal-agent --filter @di-framework/tui --ignore-scripts --frozen-lockfile)
bun start
```

`case-data/INSTRUCTIONS.md` is the blank template. The agent reads
`case-data/README.md` on every request. Leave unresolved facts as `UNKNOWN`.

Use `/new <label>` to create a conversation, `/cases` to list conversations,
`/case <label>` to switch, or `/resume` to open the interactive sidebar.
The local `db.sqlite` stores conversations, successful chat turns, public
progress notes and every revision of the seven case stages. The TUI restores the
selected transcript after restart. The agent receives the latest revision of
each stage and recent chat, up to 20 exchanges total. Conversations share the
same `case-data/` directory. Use separate workspaces for different matters.
Keep this database private. It holds plain text.

## CourtListener search

The plugin starts the CourtListener MCP at
`.agents/plugins/legal/mcp/caselaw.ts`. Semantic search uses DI Framework's
`S3VectorStore` with the private `courtlistener/modernbert-768` index in
`us-west-2`. The agent uses `onnxruntime-web` directly for local query inference
with ModernBERT's 64-bit integer inputs.

Install `uv`, then export and verify the local model once:

```sh
bun run embeddings:prepare
# If using an AWS login profile, authenticate with: aws login
bun .agents/plugins/legal/mcp/caselaw.ts --warmup
```

Preparation downloads the Free Law Project model and a pinned Python export runtime,
exports an unquantized ONNX graph (about 600 MB), and compares the TypeScript
tokenizer, vectors, padding behavior, and fixture retrieval rankings with Python.
The bundle and its checksum/verification records live in `.cache/courtlistener-onnx/`;
they are generated locally and excluded from Git. Rerun `bun run embeddings:verify`
to repeat the checks without exporting. Unverified or changed bundles are rejected.

Queries use `freelawproject/modernbert-embed-base_finetune_512` at revision
`04f0141fbc045122439d28d51ba670f3091e9ed8`, with the same tokenizer,
`search_query: ` prefix, masked mean pooling, and L2 normalization. The pinned
model's actual sequence limit is 8,192 tokens despite `_512` in its name.
ONNX Runtime Web runs the graph on WASM CPU in a reusable Bun worker. Cancellation
or the 60-second inference timeout terminates the worker; the next request reloads it.
Python is used only for preparation, with no subprocess or download during a query.

Query text stays local; only the vector goes to AWS. The AWS SDK uses its default credential chain (environment, shared profiles,
login/SSO sessions, or workload roles). Search and object retrieval call the SDK
directly; they do not launch the AWS CLI. No separately running embedding server
is needed. This change preserves the existing vector space; it does not train a new
model or reindex opinions. See [model provenance](scripts/EMBEDDINGS.md).

`semantic_search_opinions` returns matching chunks and current import coverage.
Use `get_opinion_chunk` with its opinion ID and chunk number for more text. Results
are incomplete while import runs; missing results do not establish absence of law.
Optional `opinion_id` filtering is available, but court/date metadata is not in
this index. Similarity scores do not establish legal authority or current validity.

The existing `search_opinions` and `get_opinion` tools use CourtListener's live
REST API and require `COURTLISTENER_API_TOKEN` in the server environment.

## Workflow

Work stage by stage at the prompt.

`/intake` → `/timeline` → `/issues` → `/gaps` → `/research` → `/verify` → `/brief`

Ask ordinary questions between stages. The status line shows tool activity.
During substantive work the agent can display evidence checks with sources,
their relevance and open questions. A saved reply may still be provisional.
Failed and cancelled turns do not create a revision. Rerun a stage to capture
an updated result after answering its questions.

| Command | Effect |
| --- | --- |
| `/stages` | List saved revisions and dates for the active conversation. |
| `/show intake` | Display the latest intake reply. Any stage name works. |
| `/export timeline` | Export one saved stage. |
| `/export all` | Export the latest reply from every saved stage. |
| `/export chat` | Export the visible conversation and public updates as Markdown. |
| `/clear` | Delete ordinary chat for the active conversation and clear its transcript. Saved stage records remain available for later stages and exports. |

Exports run locally without a model call. Each command creates a new private
folder under `legal-references/{STATE}/exports/`, using `unscoped` when the
jurisdiction is unknown. The original Markdown is preserved. Intake exports
include `00-intake/scope.json` when the reply contains a valid case-specific
JSON block. Use `/help` to see commands and `/exit` to close the session.

## Use in code

Direct model calls below bypass the TUI’s SQLite persistence.

```ts
import { createChatModel } from "@di-framework/ai";
import { createLegalAgent } from "./src/agent.ts";

const legal = await createLegalAgent(
  createChatModel({ provider: "openai", auth: "subscription" }),
);
try {
  console.log((await legal.agent.chat("/intake")).content);
} finally {
  await legal.close();
}
```

## Verify

```sh
bun test
bun run typecheck
```
