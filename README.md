<div align="center">

# Scenvo

**An open, local-first multimodal canvas workbench.**

[中文](./README.zh-CN.md) · [Docs](./docs/) · [Contributing](./CONTRIBUTING.md) · [License](./LICENSE)

</div>

---

Scenvo is an infinite canvas where text, images, video, audio and shot lists live
as connected nodes. It runs entirely in your browser, keeps projects on your own
machine, and talks to an inference backend you control — a local ComfyUI
instance.

Scenvo ships no model weights and sends nothing anywhere by default. One provider
exists today — ComfyUI — with contracts for three node kinds: video, image
editing and speech. Scenvo ships no workflow graph; you import the API-format
workflows you tuned in ComfyUI. The boundary around the provider is a declaration
rather than a fork, so another backend is data, not a branch in the graph code.

## Why another canvas tool

Most node-based AI tools assume the cloud: your assets upload, your project lives
on someone else's server, and you need a connection to open your own work.

Scenvo takes the opposite stance.

- **Local-first.** Projects, media and history live in IndexedDB on your device.
  Pull the network cable and everything still works.
- **A project is a file.** Export to `.scv` — plain UTF-8 JSON with stable key
  order. It diffs cleanly, reviews like code, and survives the tool that made it.
- **One provider, a boundary that holds.** The graph code knows a node's
  parameters and nothing about what runs them. Adding a backend means registering
  an adapter, not editing the canvas.
- **Built for shot-level work.** A first-class script node with a real shot list,
  because that is the artefact every video project actually starts from.

## What it drives

Scenvo does not ship a model or a workflow. It drives the ComfyUI you already
run — more precisely, the workflows you already tuned. A video node, an image
node and an audio node each follow a separate workflow contract. You import one
API-format graph per kind in the tasks tab, and Scenvo replaces only the values
the node owns — prompt, references, and the handful of settings in its panel.
Everything else in the graph, from LoRAs to third-party nodes, stays exactly as
you built it.

The concrete node classes each contract expects are listed in
[`docs/comfyui.md`](./docs/comfyui.md). Model names in that document are
compatibility identifiers, not recommendations; the licence of a weight file
governs your use of that model, not this repository.

A graph is never rewritten in code, and no graph is bundled here.
`scripts/extract-comfy-api.mjs` has ComfyUI convert your workflow with its own
`graphToPrompt()` so it can be imported. Re-import after editing it. See
`docs/comfyui.md`.

```bash
pnpm dev            # http://localhost:5600
pnpm comfy:api path/to/workflow.json my-workflow.api.json
```

In development, requests go through Vite's `/comfy` proxy: ComfyUI sends no CORS
headers, so a cross-origin page cannot submit a prompt.

## Features

**Canvas**

- Infinite canvas with pan, zoom, marquee select, snapping and a minimap
- Five node types — text, image, video, audio, script — plus group frames
- Typed ports: a connection is only allowed when the value kinds line up
- A video node has one input and one output: whatever is wired in is assigned
  the workflow's own reference slot by kind and order, which is what makes
  `@图片1` mean the same asset in the prompt and in the graph
- Settings open on click: the eight official aspect ratios (four landscape, four
  portrait), four resolution tiers, duration presets plus a free slider, steps
  (default 10) and a seed
- The prompt field grows with its content; typing `@` opens a thumbnail picker
- Left rail with four tabs — nodes, assets, tasks, hardware — where the tasks tab
  shows live progress and the hardware tab shows VRAM
- Right-click for text, image, video, audio, or upload (which picks the node type
  from the file)
- Connections glow, animate while work flows through them, and reveal a scissors
  that cuts them on click
- Image crop with ratio presets; producing a crop writes a new file and a new,
  already-connected node
- Instruction-based image editing through the image workflow: the node's own
  picture is `<image1>`, wired pictures follow, and the result lands as a new
  linked node so the source is never overwritten
- Audio node with waveform playback and voice cloning through the audio
  workflow — the voice is a wired audio node, or the clip the node already holds,
  with speed and eight emotion presets from the panel
- Nodes are named on creation (`图片1`, `图片2` …) by kind
- Cycle detection, duplicate rejection and live feedback while dragging a link
- Resize, collapse, lock, duplicate, group, z-order
- Node stepping with a counter, and orphan detection
- One-click tidy layout: a deterministic layered arrangement, undoable
- Focus mode, snapping toggle, connection visibility, read-only view
- Alignment guides with magnetic snap; align and distribute for a selection

**Editing**

- Full undo and redo with command coalescing, so a burst of typing is one step
- Inline rename: double-click a node title
- Shot list editor with scene, frame description, shot size, camera move,
  dialogue and duration; drag rows to reorder
- Shot list export to CSV and Markdown
- Audio waveform rendering with scrub-to-seek
- Inline media preview, with non-destructive rotate and flip for images

**Projects**

- Autosave to IndexedDB; reopen the browser and your canvas is where you left it
- Multiple local projects with rename, duplicate and delete
- Import and export `.scv` with validation and forward-compatible parsing
- Content-addressed media store: dropping the same file twice stores it once

**Interface**

- Dark and light themes driven by CSS variables
- Simplified Chinese and English, switchable at runtime
- Keyboard-first: space-drag to pan, `T` for a text node, `Ctrl+Z` to undo

## Quick start

Requires **Node.js 20 or newer** and **pnpm 9**.

```bash
git clone https://github.com/SmoneX/scenvo.git
cd scenvo
pnpm install
pnpm dev
```

Open <http://localhost:5600>.

The dev server binds to your LAN as well, so other machines on the network can
open the workbench at `http://<your-ip>:5600`. This is how Scenvo is normally
used inside a small team: one machine serves, everyone else opens a browser tab.

The dev server has no authentication, and its `/comfy` proxy reaches your
ComfyUI from any machine that can open the page. Keep it on a trusted LAN and do
not expose port 5600 to the internet.

### Build

```bash
pnpm build      # type-check, then bundle to apps/web/dist
pnpm preview    # serve the production build on port 5600
```

The build is a static site. Any static host or reverse proxy will do.

## Using the canvas

| Action | How |
| --- | --- |
| Pan | Hold `Space` and drag, or drag with the middle mouse button |
| Zoom | Scroll, or `Ctrl` + scroll; presets at 50/100/200% in the status bar |
| Select many | Drag on empty canvas |
| New text node | Press `T`, or double-click empty canvas |
| Context menu | Right-click the canvas, a node, or a connection |
| Search nodes | `Ctrl` + `F` |
| Step through nodes | `[` / `]`, or the counter at the bottom left |
| Rename a node | Double-click its title |
| Focus a node | Double-click it; `Esc` to exit |
| Nudge | Arrow keys (1px, `Shift` for 16px) |
| Connect nodes | Drag from a port on the right of one node to a port on the left of another |
| Duplicate | `Ctrl` + `D` |
| Group | `Ctrl` + `G` |
| Delete | `Delete` |
| Undo / redo | `Ctrl` + `Z` / `Ctrl` + `Shift` + `Z` |
| Tidy the layout | Wand icon in the toolbar |
| Fit to view | `Shift` + `1` |
| Save | `Ctrl` + `S` (autosave also runs) |

Dragging a node shows alignment guides and snaps to them; the magnet button turns
snapping off when you want free placement. Selecting two or more nodes brings up
an align-and-distribute bar at the top of the canvas.

The status bar counts orphans: on a large canvas, an unconnected node is one you
will never find by looking.

Dropping a file onto the canvas creates the matching node and loads the media.
Dropping onto an existing node replaces its media.

## Test environment

Alongside the workbench there is a lab at `/lab.html`: it generates projects at
several scales and checks the document invariants.

- **Small chain (5 nodes)** one full path: prompt → image → video, plus a script
  feeding narration
- **Medium project (50 nodes)** three grouped branches, one prompt fanning out to
  eight frames
- **Stress test (200 nodes)** a grid of mixed node types, for performance work
- **All node types (9 nodes)** two of each type, one empty and one filled, for UI
  review

Plus 56 self-checks (14 invariants across 4 fixtures): acyclic graph, declared
ports, byte-stable serialisation round trips, and more — all running in the real
browser.

```bash
pnpm dev          # then open /lab.html
pnpm smoke:lab    # or run it end to end in a headless browser
```

## Project format

A `.scv` file is JSON:

```json
{
  "format": "scenvo",
  "version": 1,
  "meta": { "id": "prj_…", "name": "My project", "createdAt": "…", "updatedAt": "…" },
  "viewport": { "x": 0, "y": 0, "zoom": 1 },
  "nodes": [],
  "edges": []
}
```

Nodes carry `type`, `position`, `size` and a typed `data` payload. Edges carry
`source`, `target` and the port ids they connect. The schema is validated with
zod on import, and unknown fields are stripped rather than rejected, so a project
written by a newer build still opens.

Media is **not** embedded in `.scv`. The file holds asset ids; the binaries live in
the local asset store. This keeps projects small and diffable. An export that
bundles media into a single archive is on the roadmap.

Scenvo asks the browser for persistent storage so projects are not evicted when
disk space runs low, and the status bar reports whether that promise was granted.
Export `.scv` for a copy that lives outside the browser; the file alone does not
carry the media.

## Architecture

```
apps/web          React client: canvas, nodes, panels, persistence
packages/core     Document model, graph algorithms, history — no DOM
```

`packages/core` has no browser dependencies. It is the same code that will run
inside a server or an agent later, which is why graph validation and document
parsing live there rather than in the UI.

**Design notes worth knowing before you change things:**

- **Every mutation goes through `commit`.** It produces the next document with
  immer and pushes a command onto the history stack. Structural sharing means a
  history entry costs only what changed.
- **The document owns node size and position.** React Flow is allowed to move
  nodes during a drag, but the result is written back once, on drag end. Writing
  on every pointer move would flood the undo stack.
- **Port ids are resolved, not assumed.** React Flow emits generic `in`/`out`
  handles when none is given; `resolvePortId` maps those to the node's declared
  ports so stored edges are always concrete.
- **`toScv` is pure.** It never touches timestamps, so serialising an unchanged
  document twice yields identical bytes.

## Status

0.3.0 supports three ComfyUI workflow contracts end to end: you wire a prompt to
a video node, press Generate, watch the percentage, and the finished clip lands
back on the node. The same loop edits pictures through the image contract and
synthesises voice through the audio contract once you import each workflow.

- [x] Infinite canvas, five node types, typed connections
- [x] Undo/redo, grouping, project persistence, `.scv` import/export
- [x] Dark/light themes, Chinese and English
- [x] ComfyUI execution for the video contract — text-to-video and
      reference-to-video, with a user-imported API workflow
- [x] ComfyUI image editing through the image contract — `<imageN>` references
      and non-destructive, connected results
- [x] ComfyUI speech through the audio contract — five languages, speed, eight
      emotion presets, and a cloned voice taken from the graph
- [x] `@图片1` references numbered the way the graph fills its own slots
- [ ] A second provider. Nothing is planned; the boundary is there for whoever
      needs one.
- [ ] Image tools beyond instruction editing: matting, outpainting, upscaling, erase
- [ ] Media-bundling export

The canvas is deliberately narrow. No timeline, no 3D directing stage, no
collaboration — those make a different product, and a local-first tool earns its
keep by doing one thing completely.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](./CONTRIBUTING.md)
first — it covers the commit style, the test expectations, and the one rule that
matters most: **do not commit media or model weights.**

## Usage boundaries

Scenvo is a local-first canvas. It runs no online service, has no accounts and
collects no telemetry; generation comes from a ComfyUI (or compatible) backend
you run yourself.

**What is and is not included**

- This repository contains application code only. It ships no model weights,
  LoRAs, third-party nodes, workflow graphs or generated media.
- Model and LoRA licences are set by their respective rights holders and may
  restrict commercial use. Check them before you connect a backend.

**Where it fits**

- Personal or internal offline and air-gapped work, prototyping and teaching.
- Connecting to a self-hosted inference backend on hardware you control.

**Evaluate before use**

- Regulated environments such as classified, defence, medical, financial or
  safety-critical work: the software has not been assessed for them and makes
  no compliance claim.
- Real people's likenesses, minors, other people's voices or works: obtain the
  necessary permissions and follow applicable deepfake-disclosure, copyright
  and personality-rights rules. Voice cloning requires the speaker's explicit
  consent and must not be used to impersonate, defraud or make false
  endorsements.
- Any unlawful use, or use that infringes the rights of others.

**Responsibility**

- You are responsible for prompts, input media and generated output.
- The software is provided "as is", without warranties of any kind and without
  any promise of support, availability or security.
- This section is usage guidance, not an additional restriction on the
  Apache-2.0 licence.

**Name and endorsement**

- Apache-2.0 grants no right to the "Scenvo" name or marks. Do not imply that
  the author or this project endorses your product or deployment.
- Third-party model names may appear in the technical documentation for
  compatibility only. They belong to their respective owners; naming a model
  implies neither that its owner endorses Scenvo nor that Scenvo endorses it.
- Scenvo is a personal project, unrelated to any employer, and does not
  represent anyone else's position.

## License

Apache-2.0. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE). Authorship is
recorded in [AUTHORS](./AUTHORS); if you cite the project, use
[CITATION.cff](./CITATION.cff).

The web build includes the full texts of its third-party dependencies in
[THIRD_PARTY_LICENSES.txt](./apps/web/public/THIRD_PARTY_LICENSES.txt).

Scenvo does not ship model weights. If you connect it to a model provider, that
provider's licence governs your use of the model — some permit commercial use,
some do not. Check before you rely on it.
