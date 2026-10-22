/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * The bridge between a video node and a running ComfyUI.
 *
 * One generation is: collect the references wired into the node, push their
 * bytes into ComfyUI's input folder, build the H3 prompt from the project's
 * workflow template, queue it, follow progress, then pull the finished mp4 back
 * into the local asset store and attach it to the node.
 *
 * All of that lives here rather than in a component because the work outlives
 * any one render: a clip taking four minutes must keep going while the user
 * pans, edits another node, or closes the inspector.
 */

import {
  normalizeParams,
  type ScenvoDocument,
  type ScenvoNode,
  type VideoGenerationParams,
} from '@scenvo/core'

import { useCanvasStore } from '@/store/canvasStore'
import { useUiStore } from '@/store/uiStore'
import { getAsset } from '@/lib/db'
import { importFile } from '@/lib/media'
import { collectReferences } from '@/lib/references'

import { ComfyClient, ComfyPromptError } from './client'
import { useComfyStore } from './comfyStore'
import {
  buildH3Prompt,
  fitReferences,
  type UploadedMedia,
} from './h3Workflow'

let client: ComfyClient | null = null
let disconnect: (() => void) | null = null
let probeTimer: ReturnType<typeof setInterval> | null = null

/** Node id per prompt id, so an event can find the node it belongs to. */
const nodeByPrompt = new Map<string, string>()

/** Uploaded assets, so repeats of the same reference do not re-send bytes. */
const uploaded = new Map<string, UploadedMedia>()

/**
 * Where requests go.
 *
 * In development the page runs on :5600 and ComfyUI on :8188, and ComfyUI sends
 * no CORS headers — so requests are routed through the dev server's `/comfy`
 * proxy. A production build talks to the configured address directly; in that
 * arrangement both are served from one origin, or ComfyUI is started with
 * `--enable-cors-header`.
 */
function requestBase(url: string): string | undefined {
  return import.meta.env.DEV ? '/comfy' : url
}

export function getClient(): ComfyClient {
  const { url } = useComfyStore.getState()
  const base = requestBase(url)
  if (!client || client.url !== url) {
    disconnect?.()
    client = new ComfyClient({ url, base })
    connectEvents(client)
  }
  return client
}

function connectEvents(activeClient: ComfyClient): void {
  disconnect?.()
  disconnect = activeClient.connect((event) => {
    const store = useComfyStore.getState()
    const canvas = useCanvasStore.getState()

    switch (event.type) {
      case 'progress': {
        const nodeId = nodeByPrompt.get(event.data.promptId)
        const ratio = event.data.max > 0 ? event.data.value / event.data.max : 0
        store.patchTask(event.data.promptId, {
          status: 'running',
          progress: ratio,
          currentNode: event.data.nodeId,
        })
        if (nodeId) {
          canvas.patchVideoJob(nodeId, {
            status: 'running',
            progress: ratio,
            currentNode: event.data.nodeId,
          })
          canvas.setRunningNode(nodeId)
        }
        break
      }

      case 'executing': {
        if (event.nodeId === null) {
          // ComfyUI sends a null node when the prompt is finished, including the
          // decode and encode steps that follow the sampler.
          void finalize(event.promptId)
          break
        }
        if (event.nodeId === '') {
          store.patchTask(event.promptId, { status: 'running' })
          const nodeId = nodeByPrompt.get(event.promptId)
          if (nodeId) canvas.patchVideoJob(nodeId, { status: 'running' })
        }
        break
      }

      case 'error': {
        const nodeId = nodeByPrompt.get(event.promptId)
        store.patchTask(event.promptId, {
          status: 'failed',
          message: event.message,
        })
        if (nodeId) {
          canvas.patchVideoJob(nodeId, { status: 'failed', message: event.message })
        }
        break
      }

      case 'status':
        void refreshQueue()
        break
    }
  })
}

export async function probe(): Promise<void> {
  const store = useComfyStore.getState()
  store.setProbing(true)
  try {
    const stats = await getClient().stats()
    useComfyStore.getState().setStats(stats)
    await refreshQueue()
  } catch (error) {
    useComfyStore.getState().setStats(null, error instanceof Error ? error.message : String(error))
  } finally {
    useComfyStore.getState().setProbing(false)
  }
}

export async function refreshQueue(): Promise<void> {
  try {
    const state = await getClient().queueState()
    useComfyStore.getState().setQueue(state.running, state.pending)
  } catch {
    /* the probe already reports reachability; a failed queue read is not news */
  }
}

/** Prompts already being finalised, so a slow read is not started twice. */
const finalizing = new Set<string>()

/**
 * A safety net under the websocket.
 *
 * The socket is the fast path for progress, but it is also the only thing that
 * reports completion: if it drops during a four-minute render, the node would
 * sit at "running" forever. This asks the server directly instead, which costs
 * one request every few seconds and makes the difference between a stuck node
 * and a finished one.
 */
async function pollRunningJobs(): Promise<void> {
  const canvas = useCanvasStore.getState()
  for (const node of canvas.doc.nodes) {
    if (node.type !== 'video') continue
    const job = (node as ScenvoNode<'video'>).data.job
    if (!job?.promptId) continue
    if (job.status !== 'queued' && job.status !== 'running') continue
    if (finalizing.has(job.promptId)) continue

    const entry = await getClient()
      .history(job.promptId)
      .catch(() => null)
    if (!entry) continue
    if (entry.outcome === 'unknown' && entry.files.length === 0) continue

    finalizing.add(job.promptId)
    try {
      await finalize(job.promptId)
    } finally {
      finalizing.delete(job.promptId)
    }
  }
}

/** Starts the reachability poll. Idempotent. */
export function startMonitoring(intervalMs = 5000): void {
  if (probeTimer) return
  void probe()
  probeTimer = setInterval(() => {
    void probe()
    void pollRunningJobs()
  }, intervalMs)
}

export function stopMonitoring(): void {
  if (probeTimer) clearInterval(probeTimer)
  probeTimer = null
  disconnect?.()
  disconnect = null
  client = null
}

/** Media nodes feeding `nodeId`, in wire order. */
function referenceNodes(doc: ScenvoDocument, nodeId: string): { node: ScenvoNode }[] {
  const refs = collectReferences(doc, nodeId, 'zh')
  return refs
    .map((ref) => ({ node: doc.nodes.find((node) => node.id === ref.nodeId) }))
    .filter((entry): entry is { node: ScenvoNode } => Boolean(entry.node))
}

function extensionFor(name: string, mime: string): string {
  const fromName = /\.[a-z0-9]{2,5}$/i.exec(name)?.[0]
  if (fromName) return fromName.toLowerCase()
  if (mime.startsWith('video/')) return '.mp4'
  if (mime.startsWith('audio/')) return '.wav'
  return '.png'
}

async function uploadReference(node: ScenvoNode): Promise<UploadedMedia> {
  const data = node.data as {
    assetId?: string
    fileName?: string
    mime?: string
  }

  const cacheKey = `${data.assetId ?? node.id}`
  const cached = uploaded.get(cacheKey)
  if (cached) return cached

  if (!data.assetId) throw new Error(`"${node.title ?? node.id}" has no stored file to send.`)

  const record = await getAsset(data.assetId)
  if (!record) throw new Error(`"${node.title ?? node.id}" is missing from the local store.`)

  const extension = extensionFor(record.name, record.mime)
  const base = data.assetId.slice(0, 16).replace(/[^a-z0-9]/gi, '')
  // Deterministic name: the same asset always lands on the same file, so a
  // re-run overwrites its own input instead of piling up copies.
  const name = `scenvo_${base}${extension}`

  const file = new File([record.blob], name, { type: record.mime })
  const result = await getClient().upload(file, name)

  const media: UploadedMedia = {
    name: result.name,
    subfolder: result.subfolder,
    kind: node.type === 'image' ? 'image' : node.type === 'video' ? 'video' : 'audio',
  }
  uploaded.set(cacheKey, media)
  return media
}

export type SubmitFailure =
  | { ok: false; reason: 'not-video' | 'empty-prompt' | 'offline' | 'upload' | 'rejected'; message: string }
  | { ok: true; promptId: string }

/**
 * Queues one generation for a video node.
 *
 * The prompt is taken from the node, or from a text node wired into it, and is
 * written back to the node before submission so the document explains the
 * request on its own.
 */
export async function submitGeneration(nodeId: string): Promise<SubmitFailure> {
  const canvas = useCanvasStore.getState()
  const node = canvas.doc.nodes.find((entry) => entry.id === nodeId)
  if (!node || node.type !== 'video') {
    return { ok: false, reason: 'not-video', message: 'Not a video node.' }
  }

  const video = node as ScenvoNode<'video'>
  const params: VideoGenerationParams = normalizeParams(video.data.params)
  const typed = video.data.prompt?.trim() ?? ''
  const wired = wiredPromptText(canvas.doc, nodeId)
  const prompt = typed || wired

  if (!prompt) {
    return { ok: false, reason: 'empty-prompt', message: 'Write a prompt, or wire a text node in.' }
  }

  const comfy = useComfyStore.getState()
  if (!comfy.online) {
    return { ok: false, reason: 'offline', message: `ComfyUI is not reachable at ${comfy.url}.` }
  }

  // --- references --------------------------------------------------------
  const media: UploadedMedia[] = []
  try {
    for (const entry of referenceNodes(canvas.doc, nodeId)) {
      media.push(await uploadReference(entry.node))
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'upload',
      message: error instanceof Error ? error.message : 'Could not upload a reference.',
    }
  }

  const budget = fitReferences(media)
  if (budget.dropped.length > 0) {
    useUiStore
      .getState()
      .pushToast(
        `${budget.dropped.length} reference(s) exceed what the workflow accepts and were skipped.`,
        'error',
      )
  }

  // --- prompt graph ------------------------------------------------------
  let promptId: string
  try {
    const built = buildH3Prompt({
      params,
      prompt,
      references: budget.accepted,
      filenamePrefix: 'Scenvo',
    })
    promptId = await getClient().queue(built.graph)
  } catch (error) {
    const detail =
      error instanceof ComfyPromptError
        ? [error.message, ...error.nodeErrors.slice(1, 3)].join(' — ')
        : error instanceof Error
          ? error.message
          : String(error)
    canvas.patchVideoJob(nodeId, { status: 'failed', message: detail })
    return { ok: false, reason: 'rejected', message: detail }
  }

  // --- record it ---------------------------------------------------------
  nodeByPrompt.set(promptId, nodeId)

  canvas.patchVideoJob(nodeId, {
    status: 'queued',
    promptId,
    requestedAt: Date.now(),
    progress: 0,
    message: undefined,
  })
  if (!video.data.prompt?.trim() && wired) {
    canvas.updateNodeData(nodeId, { prompt: wired })
  }
  canvas.updateVideoParams(nodeId, params)

  useComfyStore.getState().addTask({
    promptId,
    nodeId,
    nodeTitle: node.title ?? 'Video',
    progress: 0,
    queuedAt: Date.now(),
    status: 'queued',
  })

  void refreshQueue()
  return { ok: true, promptId }
}

/** Text from a text node feeding this node's prompt port. */
function wiredPromptText(doc: ScenvoDocument, nodeId: string): string {
  for (const edge of doc.edges) {
    if (edge.target !== nodeId) continue
    const source = doc.nodes.find((node) => node.id === edge.source)
    if (source?.type !== 'text') continue
    const text = (source.data as { text?: string }).text?.trim()
    if (text) return text
  }
  return ''
}

/**
 * Reads a finished prompt back and attaches the clip to its node.
 *
 * ComfyUI's websocket says "done" before the file is necessarily flushed, so the
 * history read is retried briefly rather than trusted on the first try.
 */
async function finalize(promptId: string): Promise<void> {
  if (finalizing.has(promptId)) return
  finalizing.add(promptId)
  const nodeId = nodeByPrompt.get(promptId)
  const canvas = useCanvasStore.getState()
  const comfy = useComfyStore.getState()

  let entry = null
  for (let attempt = 0; attempt < 10; attempt += 1) {
    entry = await getClient().history(promptId).catch(() => null)
    if (entry && (entry.outcome !== 'unknown' || entry.files.length > 0)) break
    await new Promise((resolve) => setTimeout(resolve, 500))
  }

  if (!entry) {
    if (nodeId) canvas.patchVideoJob(nodeId, { status: 'failed', message: 'No result came back.' })
    comfy.patchTask(promptId, { status: 'failed', message: 'No result came back.' })
    return
  }

  if (entry.outcome === 'error') {
    const message = entry.error ?? 'Execution failed.'
    if (nodeId) canvas.patchVideoJob(nodeId, { status: 'failed', message })
    comfy.patchTask(promptId, { status: 'failed', message })
    return
  }

  const clip = entry.files.find((file) => file.kind === 'video')
  if (!clip) {
    const message = 'The workflow finished but produced no video.'
    if (nodeId) canvas.patchVideoJob(nodeId, { status: 'failed', message })
    comfy.patchTask(promptId, { status: 'failed', message })
    return
  }

  try {
    const blob = await getClient().download(clip)
    const file = new File([blob], clip.filename, { type: 'video/mp4' })
    const imported = await importFile(file)

    if (nodeId) {
      canvas.updateNodeData(nodeId, {
        assetId: imported.assetId,
        previewUrl: imported.previewUrl,
        fileName: imported.name,
        mime: imported.mime,
        width: imported.width,
        height: imported.height,
        duration: imported.duration,
      })
      canvas.patchVideoJob(nodeId, {
        status: 'done',
        progress: 1,
        message: undefined,
        currentNode: undefined,
      })
      canvas.setRunningNode(null)
    }

    comfy.patchTask(promptId, { status: 'done', progress: 1 })
    useUiStore.getState().pushToast('Clip ready.', 'success')
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not download the result.'
    if (nodeId) canvas.patchVideoJob(nodeId, { status: 'failed', message })
    comfy.patchTask(promptId, { status: 'failed', message })
  } finally {
    nodeByPrompt.delete(promptId)
    finalizing.delete(promptId)
  }
}

/** Cancels a queued or running prompt. */
export async function cancelGeneration(promptId: string): Promise<void> {
  await getClient().cancel(promptId).catch(() => undefined)
  const nodeId = nodeByPrompt.get(promptId)
  if (nodeId) useCanvasStore.getState().patchVideoJob(nodeId, { status: 'failed', message: 'Cancelled.' })
  useComfyStore.getState().patchTask(promptId, { status: 'failed', message: 'Cancelled.' })
  nodeByPrompt.delete(promptId)
  void refreshQueue()
}

/** Re-attaches to prompts that were queued before a reload. */
export async function reconcile(): Promise<void> {
  const canvas = useCanvasStore.getState()
  const comfy = useComfyStore.getState()

  for (const node of canvas.doc.nodes) {
    if (node.type !== 'video') continue
    const job = (node as ScenvoNode<'video'>).data.job
    if (!job?.promptId) continue
    if (job.status !== 'queued' && job.status !== 'running') continue

    nodeByPrompt.set(job.promptId, node.id)

    // A prompt that vanished from history and the queue will never report back.
    const entry = await getClient().history(job.promptId).catch(() => null)
    if (entry) {
      await finalize(job.promptId)
      continue
    }
    const state = comfy.pending.concat(comfy.running)
    if (!state.some((item) => item.promptId === job.promptId)) {
      canvas.patchVideoJob(node.id, {
        status: 'failed',
        message: 'ComfyUI no longer has this task.',
      })
    }
  }
}
