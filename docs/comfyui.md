# Connecting ComfyUI

Scenvo does not ship a video model. It drives one that you already have.

The contract is a workflow file: you build and tune the graph in ComfyUI, Scenvo
converts it to API format, and from then on a click on a video node submits that
graph with a handful of values replaced.

## Why the workflow is not rebuilt in TypeScript

A H3 graph is not four nodes. The reference workflow used here is a hundred nodes
in the editor and twenty-nine in API form: two LoRAs, a block-sparse attention
patch, a sigma shift, a chunked feed-forward wrapper, a self-lifting two-stage
sampler and its upscaler. Rebuilding that in code would mean re-deriving every
one of those decisions, and every ComfyUI-side tweak would have to be ported.

So the graph stays yours. `scripts/extract-comfy-api.mjs` opens a running
ComfyUI, loads your workflow, and calls the *same* `graphToPrompt()` the Queue
button uses. Whatever you tuned is exactly what runs.

```bash
node scripts/extract-comfy-api.mjs \
  "$COMFYUI/user/default/workflows/your-workflow.json" \
  apps/web/src/providers/comfy/workflows/minimax-h3.api.json
```

Re-run it whenever you edit the workflow. Nothing else needs to change: the
values Scenvo owns are found by node class, not by node id, so a re-export that
renumbers everything still works.

## Which values Scenvo replaces

| Control | Where it lands in the graph |
| --- | --- |
| Prompt | the `Text` node feeding `MiniMaxH3ReferenceToVideo.prompt` |
| Aspect ratio | `ResolutionSelector.aspect_ratio` — one of the eight official labels |
| Resolution | `ResolutionSelector.megapixels` |
| Duration (seconds) | the `PrimitiveFloat` feeding `ComfyMathExpression`, which converts to the model's frame stride |
| Steps | `BasicScheduler.steps` |
| Seed | `RandomNoise.noise_seed` |
| References | `ref_image_N` / `ref_video_N` / `ref_audio_N` on the main node |

Everything else — sampler, scheduler, LoRA strengths, `ref_image_size`, the
upscaler, the encoder settings — is untouched.

### Two adjustments made on the way in

- **`transition_step` follows the step count.** The sampler hands over to the
  upscaler at `transition_step`, and ComfyUI rejects a handover at or past the
  last step. Ask for four steps with the tuned value of six and you get
  `transition_step 6 out of range for 4 steps`. Scenvo pulls the handover back to
  `steps - 1` instead, which is what the sampler means anyway.
- **Unreachable nodes are dropped.** A reference you removed in Scenvo leaves its
  `LoadImage` behind in the template. ComfyUI validates every node it is given,
  including orphans, so those are pruned before submission.

## Addressing ComfyUI

The client talks to `http://127.0.0.1:8188` by default; change it in the tasks
tab.

**In development** requests run through Vite's `/comfy` proxy. This is not a
convenience — ComfyUI sends no CORS headers, so a page on `:5600` cannot call
`:8188` directly. One detail matters more than it looks:

```ts
// apps/web/vite.config.ts
changeOrigin: false  // must stay false
```

ComfyUI refuses any request whose `Host` and `Origin` disagree when the host is
loopback, which is exactly what `changeOrigin: true` produces. The failure is a
bare 403 with no body.

**In production** the build calls the configured address directly. Put both
behind one origin (a reverse proxy on the same host), or start ComfyUI with
`--enable-cors-header`.

## References and `@图片1`

The workflow exposes twenty reference slots. The node exposes one input, because
a person wiring a shot makes one decision, not twenty.

Anything connected is sorted by its own type and assigned the next slot of that
kind, in connection order. That ordering is also what numbers the tokens you type
with `@`:

```
first image wired  → ref_images.ref_image_0  → @图片1
second image       → ref_images.ref_image_1  → @图片2
first clip         → ref_videos.ref_video_0  → @视频1
first audio        → ref_audios.ref_audio_0  → @音频1
```

Sending a tenth image would be silently ignored by ComfyUI, so excess references
are dropped with a message rather than discarded quietly.

## Watching a render

Progress arrives over ComfyUI's websocket and moves a bar along the node header.
The socket is the fast path, not the only one: a poll of `/history` runs every
five seconds as a safety net, so a dropped socket during a four-minute render
does not leave a node stuck at "running" forever.

A finished clip is downloaded through `/view`, imported into the
content-addressed asset store, and attached to the node. The project keeps its
renders; nothing depends on ComfyUI's output folder afterwards.

## What the shipped template requires

`providers/comfy/workflows/minimax-h3.api.json` uses **only nodes that ship with
ComfyUI** — nothing from `custom_nodes/`. Install ComfyUI, put the model files
where it expects them, and the template runs.

- **ComfyUI 0.39 or newer.** `MiniMaxH3ReferenceToVideo`, `BlockSparseAttention`,
  `ModelAttentionBackend` and the `Text` primitive are all `comfy_extras` nodes,
  but they landed over several releases. Older builds reject the prompt with
  `class not registered`.
- **Models** — one `diffusion_models` file that can do ref2va
  (`minimax_h3_hybrid_fl2va_ref2va_*`), the video and audio VAEs, a
  `qwen3vl_32b_minimax_h3` text encoder, and the DMAD LoRA. The template names
  specific files; adjust the four loader nodes to whatever your build ships.
  None of these are bundled — the repository ships no weights.

| Node | Kind | Source |
| --- | --- | --- |
| `UNETLoader`, `CLIPLoader`, `VAELoader`, `LoadImage`, `VAEDecode` | model + media IO | `nodes.py` |
| `MiniMaxH3ReferenceToVideo`, `MiniMaxH3SigmaShift` | H3 conditioning and shift | `comfy_extras/nodes_minimax_h3.py` |
| `BlockSparseAttention`, `ModelAttentionBackend` | attention patches | `comfy_extras/nodes_sparse_attention.py`, `nodes_model_advanced.py` |
| `ResolutionSelector` | official width/height from ratio + megapixels | `comfy_extras/nodes_resolution.py` |
| `RandomNoise`, `BasicGuider`, `SamplerCustomAdvanced`, `KSamplerSelect`, `BasicScheduler` | the sampling chain | `comfy_extras/nodes_custom_sampler.py` |
| `CreateVideo`, `SaveVideo` | output | `comfy_extras/nodes_video.py` |
| `PrimitiveFloat`, `ComfyMathExpression`, `Text` | seconds → frame count, prompt | `comfy_extras/nodes_primitive.py`, `nodes_math.py` |

**Why the sampling chain is stock.** The official H3 nodes say it plainly:
"sampling runs on the flat pack with any stock sampler". A two-stage sampler with
an upscaler (SelfLift) gives a sharper result and is what the reference graph
used, but it is a third-party node, so the shipped template does not use it. If
you have it installed, export your own workflow over the template — the values
Scenvo writes are found by node class, so it adapts to a graph it has never seen.

If a node or a model is missing, ComfyUI rejects the prompt with a per-node error
that Scenvo surfaces verbatim in the node's job strip.
