# Connecting ComfyUI

Scenvo does not ship a model. It drives the ones you already have.

Model and node-class names here are compatibility identifiers, not
recommendations. They belong to their respective owners; naming one implies no
endorsement either way. The licence of a weight file governs your use of that
model, not this repository. Scenvo distributes no weights, LoRAs, third-party
nodes or workflow graphs.

The contract is an API-format workflow file that you import once for each node
kind. You build and tune the graph in ComfyUI, export it, and Scenvo submits that
graph with a handful of values replaced.

Scenvo ships no workflow. The three node kinds have contracts, not bundled
graphs:

| Node | Classes and wiring the contract needs |
| --- | --- |
| video | `MiniMaxH3ReferenceToVideo`; a prompt source wired into it; a resolution source (`ResolutionSelector` or a width link); a seed source (`SelfLiftH3Sampler`, `KSampler` or `RandomNoise`); a `BasicScheduler`; and `SaveVideo` or `VHS_VideoCombine` |
| image | `TextEncodeQwenImage21`; `SamplerCustomAdvanced`; `RandomNoise` or `KSampler`; `VAEDecode` with a VAE linked; `SaveImage` |
| audio | `IndexTTS2_5Node`; `SaveAudioMP3` or `SaveAudio` |

Everything else in the graph — loaders, LoRAs, attention patches, the upscaler,
third-party nodes — is yours. Scenvo finds the classes above wherever they sit
and replaces only the values the node owns. A graph that does not satisfy its
contract is rejected at import, with the missing class or wiring named.

They share one bridge ([`providers/comfy/runtime.ts`](../apps/web/src/providers/comfy/runtime.ts)):
upload references, build the graph, queue it, follow progress, download the
result, attach it to a node.


## Why the workflow is not rebuilt in TypeScript

A tuned graph is not four nodes. A video graph can be a hundred nodes in the
editor: two LoRAs, a block-sparse attention patch, a sigma shift, a chunked
feed-forward wrapper, a two-stage sampler and its upscaler. Rebuilding that in
code would mean re-deriving every decision, and every ComfyUI-side tweak would
have to be ported.

So the graph stays yours, and Scenvo does not ship a copy. That also keeps the
licensing boundary clean: every node, model file and LoRA in the graph is one
you chose, installed and are responsible for. The repository distributes no
third-party node pack and no weight.

### Exporting and importing

ComfyUI's workflow menu has an **Export (API)** action. Save that JSON anywhere
outside the repository and import it in Scenvo's left rail under **Tasks →
Workflows** — one file for video, one for image, one for audio. It is kept in
this browser's local storage, not in a `.scv`, because a workflow describes a
machine rather than a scene.

`scripts/extract-comfy-api.mjs` does the same conversion for older ComfyUI
builds or for automation. It opens a running ComfyUI, loads your UI-format
workflow, and calls the *same* `graphToPrompt()` the Queue button uses:

```bash
node scripts/extract-comfy-api.mjs \
  "$COMFYUI/user/default/workflows/your-workflow.json" \
  my-workflow.api.json
```

The output defaults to `./workflow.api.json` in the current directory. It is not
a tracked path: exports are ignored by git and rejected by CI, so they cannot
enter the repository. Import that file in the app. Re-export and re-import
whenever you edit the workflow. Nothing else needs to change: the values Scenvo
owns are found by node class, not by node id, so a re-export that renumbers
everything still works.

Workflow exports may name private models or local paths and must not be
published with the project.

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

A video node's card is only ever the player. The prompt, the reference chips, the
job strip and the generate controls hang below it in a panel, the same way the
image workflow panel does: clicking the header (without dragging) opens it,
clicking again closes it, dragging the node never toggles it, and selecting
another node (or the empty canvas) closes it. The node itself never resizes to
make room — the panel floats over the canvas, so folding it leaves the card
exactly as it was, and expanding the prompt raises the box inside the panel
instead of growing the node. An empty node shows a drop target printing the
output size; a click (not a drag) on it asks for a clip. The parameter panel
behind the 调参 button is separate: that button toggles it, and a click elsewhere
on the node closes it.

### Two adjustments made on the way in

- **`transition_step` follows the step count.** The sampler hands over to the
  upscaler at `transition_step`, and ComfyUI rejects a handover at or past the
  last step. Ask for four steps with the tuned value of six and you get
  `transition_step 6 out of range for 4 steps`. Scenvo pulls the handover back to
  `steps - 1` instead, which is what the sampler means anyway.
- **Unreachable nodes are dropped.** A reference you removed in Scenvo leaves its
  `LoadImage` behind in the imported graph. ComfyUI validates every node it is
  given, including orphans, so those are pruned before submission.

## Image workflows

The image node submits the image workflow you imported in one of five modes —
text, edit, outpaint, remove, inpaint — keeping that graph's turbo chain. A click
on the node opens the panel
directly beneath it and a click on another node (or the same one) closes it;
selecting anything else closes it too. The node's own picture is the first
reference and wired images follow in connection order: the prompt's `@` list
offers them as 图片1, 图片2 …, each token carrying its thumbnail. A run rewrites
those tokens into `<image1>`, `<image2>` … — the convention the workflow's own
example prompts use — so the saved prompt stays readable and the queue receives
the form the encoder expects.

| Control | Where it lands in the graph |
| --- | --- |
| Prompt | `TextEncodeQwenImage21.prompt` |
| Resolution | `TextEncodeQwenImage21.resolution` — 1K (1024) or native 2K (2048), or 0 to keep each reference at its own size |
| Aspect | Text-to-image only; `auto` keeps the square latent, a ratio feeds `LatentUpscale` |
| References | `images.image_1` … `images.image_16` on the text encoder |
| Outpaint border | `ImagePadForOutpaint.left/top/right/bottom`, in pixels on an 8px grid |
| Selection | An uploaded white-on-black PNG, read through `ImageToMask` (red channel) |

The output latent takes the first reference's aspect ratio, which is why the
ratio control only appears in text-to-image: an edit's frame is the picture's
own, and resizing its latent would shift the edit. An edit is non-destructive.
The source keeps its picture, prompt and settings, and the result arrives as a
new image node wired to it, so the two can be compared and the result edited
again.

The workbench itself keeps the mode row, the prompt and the selection brush; 调参
opens as a second column beside it — same top, one gap to its right — with 画面比例,
分辨率 and 种子 (and the outpaint border), the same second level the video node
uses. Both resolution tiers are the model's
own: 2K is Qwen-Image-2.1's native four-megapixel budget — 2048×2048, 2400×1792,
1792×2400, 2528×1696, 1696×2528, 2752×1536 and 1536×2752 — and 1K is the
encoder's one-megapixel default: 1024×1024, 1152×864, 864×1152, 1248×832,
832×1248, 1536×864 and 864×1536. 21:9 is not in the model's seven-ratio table;
it keeps the same budget on the 32px grid (3136×1344 at 2K).

### The five modes

- **Text** (`QwenText`) sends the prompt alone and ignores wired pictures. The
  encoder's own empty latent is the starting point: `auto` keeps its square, and
  a chosen ratio stretches that zero latent onto the frame with `LatentUpscale`.
  The latent is 64-channel because the Qwen 2.1 VAE is, and no stock empty-latent
  node produces that shape — resizing the encoder's own output is what keeps the
  channels right. That VAE compresses 16 pixels per cell while `LatentUpscale`
  sizes on the 8px grid, so the requested frame is halved on the way in; without
  that, a 1536×2752 request decodes to 3072×5504.
- **Edit** (`QwenEdit`) sends the source and the wired references straight to
  the text encoder. The latent comes from the encoder's own output, so the whole
  picture can change.
- **Outpaint** (`QwenOutpaint`) grows the canvas with `ImagePadForOutpaint`. Its
  gray fill is the border and its second output is the matching mask. The padded
  frame is scaled to the encoder's working size, VAE-encoded, and only the border
  is denoised (`SetLatentNoiseMask`); afterwards the original interior is pasted
  back through the inverted border mask (`InvertMask` → `CropMask` →
  `ImageCompositeMasked`), so the untouched pixels are the untouched pixels. The
  panel shows the resulting canvas size and refuses a run with every side at
  zero.
- **Remove** (`QwenRemove`) deletes what the selection covers. The painted mask is
  thresholded to a solid marker and a green copy of the picture is composited
  over it with `ImageCompositeMasked`; the prompt then asks for the green area to
  be removed. A slightly
  grown copy of the mask feeds `SetLatentNoiseMask`, so the denoise covers the
  feathered brush edge instead of leaving a tinted rim.
- **Inpaint** (`QwenInpaint`) is the same pipeline without the green overlay: the
  prompt describes what should appear in the painted area.

Masked modes do not apply their mask to the text encoder's latent. That latent is
all zeros by design — this model rebuilds the whole frame from its references —
and a noise mask on zeros keeps zeros outside the paint, which decodes to a flat
beige frame. The graph instead runs `VAEEncode` on a copy of the picture scaled to
the encoder's working size (`ImageScale`), masks that real latent, and composites
the untouched original back over the decoded result. The crop/restore pattern is
built from stock ComfyUI nodes.

Painting happens on the picture itself, and the selection is not tied to the
remove and repaint modes: every mode except text shows the same brush, so a
region painted while editing a prompt is already there when the mode changes.
The overlay is capped at 1600px on its long side — enough for the node's size —
while the saved mask is a full-size white-on-black PNG in the asset store:
strokes are blurred slightly before that flattening so the repaint edge is
feathered instead of a hard rectangle. The selection follows its picture,
survives a reload, and is cleared when that picture is replaced.

A selection can also be handed down the wire. An image node that has no picture
of its own reads the first wired picture's selection and uses that picture as
the edit base; the selection block says which picture it came from instead of
offering a brush, since two masks on one node would be ambiguous. The picture
that owns the selection stays the base for the run, so the painted region and
the picture it was painted on always travel together. Wired pictures after the
first never supply a selection.

`LatentUpscale`, `ImagePadForOutpaint`, `ImageScale`, `VAEEncode`, `SetLatentNoiseMask`,
`ThresholdMask`, `GrowMask`, `InvertMask`, `CropMask`, `MaskToImage`,
`ImageToMask`, `ImageCompositeMasked`, `GetImageSize` and `EmptyImage` all ship
with ComfyUI. If your workflow names a third-party node, install it yourself;
Scenvo does not deliver node packs.

The image workflow's loaders must point at the model files you use — the Qwen
2.1 Turbo UNet, the `qwen3vl_8b` text encoder, the Qwen 2.1 VAE, and any LoRA
the graph names. Scenvo neither ships nor verifies those files; install them in
ComfyUI and export the graph that uses them.

## Speech

The audio node submits the audio workflow you imported. Clicking the
node (without dragging) opens the panel directly beneath it, and clicking the
node again closes it; selecting anything else also closes it. Moving or creating
the node never opens the panel. The node has one input, labelled `Text / Audio`:
a wire from a text node supplies the line, a wire from an audio node supplies the
voice, and the graph tells them apart by the source node's type.

| Control | Where it lands in the graph |
| --- | --- |
| Text | `IndexTTS2_5Node.text` |
| Language | `IndexTTS2_5Node.language` — `zh`, `en`, `ja`, `es`, `ar` |
| Speed | `IndexTTS2_5Node.duration_factor` — the slider's multiplier inverted (1.25× speed → 0.8) |
| Emotion | `IndexTTS2_5Node.emo_vector` — eight one-hot values in the node's fixed order |
| Emotion strength | `IndexTTS2_5Node.emo_alpha` — 0–1 |
| Seed | `IndexTTS2_5Node.seed` |
| Voice | `IndexTTS2_5Node.reference_audio` — a `LoadAudio` injected from the voice node |

IndexTTS clones a voice, so a reference recording is mandatory. A wired audio
node wins; otherwise the node's current clip is used, which is what "say this
again in the voice already here" means. Use only a recording you have permission
to clone; the app shows a one-time reminder before a reference is chosen or a
run is submitted. The finished clip replaces the node's
audio in place.

The panel's reference picker writes into that graph rather than into the node
being generated: the first pick creates an audio node to the left and wires it
in, and a later pick reloads that same node. Keeping the recording separate is
what lets you re-synthesise without the previous take becoming the new voice.

Emotion is `auto` by default, which sends neither input and lets the model take
the mood from the recording. Choosing a preset writes the one-hot vector — the
order is happy, angry, sad, afraid, disgusted, melancholic, surprised, calm, and
it is positional, so the vector is the only thing that should ever be edited.

Sample rate, output format and pitch are not exposed because the node accepts
none of them: the graph must end in `SaveAudioMP3` or `SaveAudio`, and the model
picks its own sample rate. The panel states the fixed output instead of offering
controls that would do nothing.

This is the only one of the three contracts that needs `custom_nodes/`: install
`ComfyUI-IndexTTS-2.5` for `IndexTTS2_5Node`, plus ComfyUI's own `SaveAudioMP3`
or `SaveAudio`. Scenvo does not ship that pack. The video and image workflows can
be built from stock ComfyUI nodes and the model files their graph names.

## Addressing ComfyUI

The client talks to `http://127.0.0.1:8188` by default; change it in the tasks
tab.

The dev server binds to the LAN and proxies `/comfy`, so anyone who can reach
`:5600` can also reach ComfyUI through it. Use a trusted network and do not
expose the port to the internet; ComfyUI has no authentication of its own.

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

A finished result is downloaded through `/view`, imported into the
content-addressed asset store, and attached to the node. A clip or a voice
replaces the node's media in place; an edited picture becomes a new linked node.

## Other clients, other tabs

ComfyUI's queue belongs to the server, not to the browser that submitted a
prompt. The tasks tab reflects that: a prompt whose id is not on a node in this
document, was not submitted by this session, and is not in the local task list
appears under 其他客户端, with progress and a cancel button. Recent `/history`
entries fill in the finished ones, capped so the panel does not become a log.
Discovered prompts are displayed only — their outputs are not downloaded into
this browser's asset store, because they belong to another session.

Within one browser, tabs coordinate through a `BroadcastChannel` rather than the
server. Saving posts the project id; a tab showing the same project reloads the
copy just written, but only if it has no unsaved edits. Task progress is mirrored
so both panels agree. Nothing leaves the machine, and no tab loses unsaved work
to another tab's save.
The project keeps its renders; nothing depends on ComfyUI's output folder
afterwards.

## What your workflow must provide

No workflows, node packs or weights are bundled. The graph you import names the
files it loads; install them in ComfyUI and adjust its loader nodes to your own
filenames. Scenvo never reads or rewrites those names.

- **ComfyUI 0.39 or newer** for the H3 nodes. `MiniMaxH3ReferenceToVideo`,
  `BlockSparseAttention`, `ModelAttentionBackend` and the `Text` primitive all
  live in `comfy_extras`, but they landed over several releases. Older builds
  reject the prompt with `class not registered`.
- **The models are whatever your graph loads.** For H3 that is usually a
  `diffusion_models` file that can do ref2va, the video and audio VAEs, a
  `qwen3vl_32b_minimax_h3` text encoder and a LoRA. For images it is the Qwen
  2.1 Turbo chain; for speech, the IndexTTS 2.5 files. None are bundled.
- **Third-party nodes are your install.** IndexTTS needs
  `ComfyUI-IndexTTS-2.5`. A VideoHelperSuite saver (`VHS_VideoCombine`) is
  accepted if your graph uses one. Scenvo distributes no node pack.

| Node | Kind | Source |
| --- | --- | --- |
| `UNETLoader`, `CLIPLoader`, `VAELoader`, `LoadImage`, `VAEDecode` | model + media IO | `nodes.py` |
| `MiniMaxH3ReferenceToVideo`, `MiniMaxH3SigmaShift` | H3 conditioning and shift | `comfy_extras/nodes_minimax_h3.py` |
| `BlockSparseAttention`, `ModelAttentionBackend` | attention patches | `comfy_extras/nodes_sparse_attention.py`, `nodes_model_advanced.py` |
| `ResolutionSelector` | official width/height from ratio + megapixels | `comfy_extras/nodes_resolution.py` |
| `RandomNoise`, `BasicGuider`, `SamplerCustomAdvanced`, `KSamplerSelect`, `BasicScheduler` | the sampling chain | `comfy_extras/nodes_custom_sampler.py` |
| `CreateVideo`, `SaveVideo` | output | `comfy_extras/nodes_video.py` |
| `PrimitiveFloat`, `ComfyMathExpression`, `Text` | seconds → frame count, prompt | `comfy_extras/nodes_primitive.py`, `nodes_math.py` |

**Sampling chain freedom.** The official H3 nodes say sampling runs on the flat
pack with any stock sampler. Your graph can use a two-stage sampler and an
upscaler if you have installed those nodes; Scenvo finds the seed and scheduler
by class and leaves the rest alone.

If a node or a model is missing, ComfyUI rejects the prompt with a per-node error
that Scenvo surfaces verbatim in the node's job strip. If the graph itself lacks
a required class, the import is refused before anything is queued.
