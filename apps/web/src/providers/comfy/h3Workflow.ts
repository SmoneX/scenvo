/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Builds a ComfyUI prompt for MiniMax H3 from the project's own workflow.
 *
 * The template in `./workflows/minimax-h3.api.json` is exported from a real,
 * hand-tuned ComfyUI workflow by `scripts/extract-comfy-api.mjs`. It is the
 * single source of truth for the model chain — samplers, LoRAs, attention
 * patches, upscaler — so Scenvo never has to model that graph and never drifts
 * from what the user actually tuned in ComfyUI.
 *
 * This file does three things to it: set the handful of values Scenvo owns,
 * attach the media the node is wired to, and drop the nodes that nothing
 * reaches any more (a removed reference leaves its loader behind).
 */

import type { AspectRatio, VideoGenerationParams } from '@scenvo/core'

import template from './workflows/minimax-h3.api.json'

type ApiNode = {
  class_type: string
  inputs: Record<string, unknown>
}

type ApiGraph = Record<string, ApiNode>

/** A media file already sitting in ComfyUI's input directory. */
export interface UploadedMedia {
  /** Name as returned by ComfyUI, possibly relative to a subfolder. */
  name: string
  subfolder?: string
  kind: 'image' | 'video' | 'audio'
}

export interface BuildOptions {
  params: VideoGenerationParams
  prompt: string
  /** References in the order they were wired, which fixes their numbering. */
  references: UploadedMedia[]
  /** Output filename prefix inside ComfyUI's output directory. */
  filenamePrefix?: string
}

/**
 * Node ids Scenvo needs to touch, discovered by class rather than hard-coded.
 *
 * The ids come from the exported template and would survive an edit, but a user
 * who re-saves their workflow may well renumber everything. Resolving by class
 * means a re-export keeps working without touching this file.
 */
export interface H3Anchors {
  main: string
  prompt: string
  aspect: string
  steps: string
  seed: string
  /**
   * Name of the seed input on that node.
   *
   * `SelfLiftH3Sampler` and `KSampler` call it `seed`; the official
   * `RandomNoise` calls it `noise_seed`. Writing the wrong key would leave the
   * template's own seed in place and silently ignore the user's.
   */
  seedInput: string
  duration: string
  output: string
}

function findOne(graph: ApiGraph, classType: string): string | null {
  for (const [id, node] of Object.entries(graph)) {
    if (node.class_type === classType) return id
  }
  return null
}

/** Follows an input link to the node that feeds it. */
function upstream(graph: ApiGraph, nodeId: string, input: string): string | null {
  const link = graph[nodeId]?.inputs?.[input]
  return Array.isArray(link) && typeof link[0] === 'string' ? link[0] : null
}

export function resolveAnchors(graph: ApiGraph): H3Anchors {
  const main = findOne(graph, 'MiniMaxH3ReferenceToVideo')
  if (!main) throw new Error('The H3 template has no MiniMaxH3ReferenceToVideo node.')

  const prompt = upstream(graph, main, 'prompt')
  if (!prompt) throw new Error('The H3 template does not wire a prompt into the main node.')

  // `length` is derived: a PrimitiveFloat (seconds) feeds a ComfyMathExpression
  // that converts to frames and snaps them to the model's 17-frame stride. The
  // seconds value is the one to set; the expression stays untouched.
  const lengthSource = upstream(graph, main, 'length')
  const duration =
    (lengthSource && upstream(graph, lengthSource, 'values.a')) ?? lengthSource

  const aspect = upstream(graph, main, 'width') ?? findOne(graph, 'ResolutionSelector')
  if (!aspect) throw new Error('The H3 template has no resolution source.')

  const seed =
    findOne(graph, 'SelfLiftH3Sampler') ??
    findOne(graph, 'KSampler') ??
    findOne(graph, 'RandomNoise')
  if (!seed) throw new Error('The H3 template has no sampler to take a seed from.')

  const seedInput = 'seed' in (graph[seed]?.inputs ?? {}) ? 'seed' : 'noise_seed'

  // Steps come from the scheduler that feeds the sampler; fall back to the only
  // scheduler in the graph.
  const samplerSigmas = upstream(graph, seed, 'sigmas')
  const steps =
    (samplerSigmas && graph[samplerSigmas]?.class_type === 'BasicScheduler'
      ? samplerSigmas
      : null) ?? findOne(graph, 'BasicScheduler')
  if (!steps) throw new Error('The H3 template has no scheduler to take steps from.')

  // `VHS_VideoCombine` is from a third-party pack; `SaveVideo` is the official
  // one. Both are accepted so an exported workflow of either shape still runs.
  const output = findOne(graph, 'VHS_VideoCombine') ?? findOne(graph, 'SaveVideo')
  if (!output) throw new Error('The H3 template has no output node.')

  return { main, prompt, aspect, steps, seed, seedInput, duration: duration ?? main, output }
}

/**
 * Removes every node not reachable from the output.
 *
 * A dropped reference leaves its loader behind, and ComfyUI validates every node
 * it is given — a LoadImage pointing at a file that is no longer uploaded fails
 * the whole run, even though nothing reads it.
 */
export function pruneUnreachable(graph: ApiGraph, keepFrom: string): ApiGraph {
  const keep = new Set<string>()
  const stack = [keepFrom]

  while (stack.length > 0) {
    const id = stack.pop() as string
    if (keep.has(id)) continue
    keep.add(id)
    const node = graph[id]
    if (!node) continue
    for (const value of Object.values(node.inputs ?? {})) {
      if (Array.isArray(value) && typeof value[0] === 'string') stack.push(value[0])
    }
  }

  const pruned: ApiGraph = {}
  for (const [id, node] of Object.entries(graph)) {
    if (keep.has(id)) pruned[id] = node
  }
  return pruned
}

/** Node ids for injected reference loaders, kept clear of the template's. */
function referenceNodeId(prefix: string, index: number): string {
  return `scenvo_${prefix}_${index + 1}`
}

/**
 * The nodes that put one media file into the graph, and the output to wire from.
 *
 * Only nodes shipped with ComfyUI are used. The video path is two nodes because
 * the conditioning slot wants an IMAGE batch, not a video: `LoadVideo` opens the
 * container and `GetVideoComponents` decodes it into frames. Its first output is
 * exactly that batch; the audio track is deliberately left unconnected, because
 * a video's own soundtrack feeds a *separate* reference slot that the model has
 * to be told to use.
 */
function referenceNodes(
  media: UploadedMedia,
  id: string,
): { nodes: ApiGraph; source: [string, number] } {
  const path = media.subfolder ? `${media.subfolder}/${media.name}` : media.name

  if (media.kind === 'image') {
    return { nodes: { [id]: { class_type: 'LoadImage', inputs: { image: path } } }, source: [id, 0] }
  }

  if (media.kind === 'video') {
    const loader = `${id}_file`
    return {
      nodes: {
        [loader]: { class_type: 'LoadVideo', inputs: { file: path } },
        [id]: { class_type: 'GetVideoComponents', inputs: { video: [loader, 0] } },
      },
      // Output 0 is the IMAGE batch the reference slot expects.
      source: [id, 0],
    }
  }

  return { nodes: { [id]: { class_type: 'LoadAudio', inputs: { audio: path } } }, source: [id, 0] }
}

export interface BuiltPrompt {
  graph: ApiGraph
  anchors: H3Anchors
  nodeCount: number
}

/**
 * Assembles the prompt graph for one generation.
 *
 * Reference slots are filled in wire order, which is what the `@图片1` tokens in
 * the prompt refer to: the first image wired is `ref_image_0`, the second
 * `ref_image_1`, and so on. Video and audio keep their own sequences, matching
 * the Image N / Video N / Audio N convention models in this family use.
 */
export function buildH3Prompt(options: BuildOptions): BuiltPrompt {
  const { params, prompt, references } = options
  const graph = structuredClone(template as unknown as ApiGraph)
  const anchors = resolveAnchors(graph)

  // --- values Scenvo owns ------------------------------------------------
  graph[anchors.main]!.inputs.prompt = prompt

  const promptNode = graph[anchors.prompt]
  if (promptNode) {
    // Some exports wire a Text node; others put the string straight on the main
    // node. Writing both is harmless and covers either shape.
    promptNode.inputs.text = prompt
  }

  graph[anchors.aspect]!.inputs.aspect_ratio = params.aspectRatio
  graph[anchors.aspect]!.inputs.megapixels = params.megapixels

  graph[anchors.duration]!.inputs.value = params.duration
  graph[anchors.steps]!.inputs.steps = params.steps

  /**
   * The sampler hands over to the upscaler partway through, at
   * `transition_step`. Six is the tuned value for the default ten steps, but it
   * is a hard requirement that the handover happens *before* the last step —
   * asking for four steps with a transition at six fails with
   * "transition_step 6 out of range for 4 steps", which is accurate and useless
   * to someone who just moved a slider.
   *
   * So the handover is pulled back to the last possible step instead. Anything
   * at or above the tuned value is left alone.
   */
  const sampler = graph[anchors.seed]
  const transition = Number(sampler?.inputs?.transition_step)
  if (sampler && Number.isFinite(transition) && params.steps <= transition) {
    sampler.inputs.transition_step = Math.max(1, params.steps - 1)
  }

  if (params.seed !== null && params.seed !== undefined) {
    graph[anchors.seed]!.inputs[anchors.seedInput] = params.seed
  }

  if (options.filenamePrefix) {
    graph[anchors.output]!.inputs.filename_prefix = options.filenamePrefix
  }

  // --- references --------------------------------------------------------
  const mainInputs = graph[anchors.main]!.inputs
  for (const key of Object.keys(mainInputs)) {
    if (/^ref_(images|videos|video_audios|audios)\./.test(key)) delete mainInputs[key]
  }

  const counters = { image: 0, video: 0, audio: 0 }
  for (const media of references) {
    const index = counters[media.kind]
    counters[media.kind] += 1

    const slot =
      media.kind === 'image'
        ? `ref_images.ref_image_${index}`
        : media.kind === 'video'
          ? `ref_videos.ref_video_${index}`
          : `ref_audios.ref_audio_${index}`

    const id = referenceNodeId(media.kind, index)
    const built = referenceNodes(media, id)
    Object.assign(graph, built.nodes)
    mainInputs[slot] = built.source
  }

  const pruned = pruneUnreachable(graph, anchors.output)

  return { graph: pruned, anchors, nodeCount: Object.keys(pruned).length }
}

/** Result of mapping a reference list onto what this workflow can accept. */
export interface ReferenceBudget {
  accepted: UploadedMedia[]
  dropped: { media: UploadedMedia; reason: string }[]
}

/**
 * Caps references at the slots the workflow actually exposes.
 *
 * The conditioning node declares nine image slots and three each of video and
 * audio. Sending a tenth image would be silently ignored by ComfyUI, which is
 * worse than telling the user.
 */
export function fitReferences(references: readonly UploadedMedia[]): ReferenceBudget {
  const limits = { image: 9, video: 3, audio: 3 }
  const used = { image: 0, video: 0, audio: 0 }
  const accepted: UploadedMedia[] = []
  const dropped: { media: UploadedMedia; reason: string }[] = []

  for (const media of references) {
    if (used[media.kind] >= limits[media.kind]) {
      dropped.push({ media, reason: `more than ${limits[media.kind]} ${media.kind} references` })
      continue
    }
    used[media.kind] += 1
    accepted.push(media)
  }

  return { accepted, dropped }
}

/** Pixel size the workflow will produce, mirroring ResolutionSelector. */
export function predictSize(aspectRatio: AspectRatio, megapixels: number, multiple = 32) {
  const match = /^(\d+):(\d+)/.exec(aspectRatio)
  const ratioW = match ? Number(match[1]) : 16
  const ratioH = match ? Number(match[2]) : 9
  const target = Math.max(0.1, megapixels) * 1_000_000

  const width = Math.sqrt((target * ratioW) / ratioH)
  const height = (width * ratioH) / ratioW
  const align = (value: number) => Math.max(multiple, Math.round(value / multiple) * multiple)

  return { width: align(width), height: align(height) }
}
