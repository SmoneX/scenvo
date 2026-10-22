/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reconnecting nodes to their stored media.
 *
 * A node cannot keep a picture inside the document: the document stores an
 * `assetId` and a `previewUrl`, and a preview URL is an object URL — a handle
 * into *this* tab's lifetime. Reload the page and every one of them is dead,
 * which is why a reopened project used to show empty frames even though the
 * bytes were sitting in IndexedDB.
 *
 * So on load each node with an asset gets a fresh URL, pointing at the display
 * derivative rather than the original. Doing it here rather than at save time
 * also gives older projects the derivative upgrade for free.
 *
 * This must not touch history: reconnecting media is not an edit the user made,
 * and an undo that only removes pictures would be a bug.
 */

import { produce } from 'immer'

import { fitImageNodeSizeForCrop, type CropRect } from '@scenvo/core'

import { useCanvasStore } from '@/store/canvasStore'

import { ensureDerivatives, releasePreview } from './media'

/** Reads the fields a media node needs, without assuming its node type. */
interface MediaData {
  assetId?: string
  previewUrl?: string
  width?: number
  height?: number
}

/**
 * Releases an object URL only when no node still displays it.
 *
 * Two nodes can point at the same URL: a duplicate keeps its original's until
 * `hydrateMediaPreviews` gives it one of its own, and a project loaded from disk
 * briefly shares them too. Revoking a URL another node is still drawing blanks
 * that node — and it looks like the *other* node failed to load, which is a
 * miserable thing to debug.
 */
export function releasePreviewIfUnused(
  url: string | undefined | null,
  exceptNodeId: string,
): void {
  if (!url) return

  const used = useCanvasStore
    .getState()
    .doc.nodes.some(
      (node) =>
        node.id !== exceptNodeId &&
        (node.data as { previewUrl?: string }).previewUrl === url,
    )

  if (!used) releasePreview(url)
}

/**
 * Moves audio nodes created at the old default size down to the new one.
 *
 * The default node size is only read at creation, so changing the spec in
 * `NODE_SPECS` leaves every existing project with the larger node — and the whole
 * point of the change was that those nodes take up too much room.
 *
 * Only nodes at *exactly* the old default are touched: a node somebody resized by
 * hand carries a size they chose, including one that happens to be near it. Like
 * media reconnection this is applied outside the command stack — opening a project
 * is not an edit, and an undo entry for "the nodes got smaller" would be nonsense.
 */
const LEGACY_AUDIO_SIZE = { width: 420, height: 112 }
const COMPACT_AUDIO_SIZE = { width: 294, height: 78 }

export function compactLegacyAudioNodes(): number {
  const store = useCanvasStore.getState()
  const doc = store.doc

  const targets = doc.nodes.filter(
    (node) =>
      node.type === 'audio' &&
      node.size.width === LEGACY_AUDIO_SIZE.width &&
      node.size.height === LEGACY_AUDIO_SIZE.height,
  )
  if (targets.length === 0) return 0

  const ids = new Set(targets.map((node) => node.id))
  const next = produce(doc, (draft) => {
    for (const node of draft.nodes) {
      if (!ids.has(node.id)) continue
      node.size = { ...COMPACT_AUDIO_SIZE }
    }
  })

  useCanvasStore.setState({ doc: next })
  return targets.length
}

/**
 * Reshapes image nodes that are still at the old fixed square.
 *
 * Image nodes now take the shape of the picture they hold, and the old default
 * was a 320×320 box for every aspect. A project written before that change would
 * keep its squares until each node was re-fitted by hand, which for a storyboard
 * is every node.
 *
 * Same rule as the audio compaction: only a node sitting at exactly the old
 * default is touched, because that is the only size that is known to be the app's
 * choice rather than the user's. Not an edit, so not in the undo stack and not
 * marked dirty.
 */
const LEGACY_IMAGE_SIZE = { width: 320, height: 320 }

export function fitLegacyImageNodes(): number {
  const store = useCanvasStore.getState()
  const doc = store.doc

  const targets = doc.nodes.filter((node) => {
    if (node.type !== 'image') return false
    if (node.size.width !== LEGACY_IMAGE_SIZE.width) return false
    if (node.size.height !== LEGACY_IMAGE_SIZE.height) return false
    const data = node.data as { width?: number; height?: number }
    return Number(data.width ?? 0) > 0 && Number(data.height ?? 0) > 0
  })
  if (targets.length === 0) return 0

  const ids = new Set(targets.map((node) => node.id))
  const next = produce(doc, (draft) => {
    for (const node of draft.nodes) {
      if (!ids.has(node.id) || node.type !== 'image') continue
      const data = node.data as { width?: number; height?: number; crop?: CropRect }
      node.size = fitImageNodeSizeForCrop(data.width ?? 0, data.height ?? 0, data.crop)
    }
  })

  useCanvasStore.setState({ doc: next })
  return targets.length
}

/**
 * Reconnects nodes to their stored media.
 *
 * `only` limits the work to specific nodes. That is what a duplicate or a paste
 * uses: a copy is created with the *same* object URL as its original — the blob
 * is identical and both live in the same session — and that is only safe until
 * someone replaces the media on one of them, at which point the old URL is
 * revoked and the other node's picture disappears with it. Giving every copy its
 * own URL removes the coupling.
 */
export async function hydrateMediaPreviews(only?: string[]): Promise<void> {
  const doc = useCanvasStore.getState().doc
  const wanted = only ? new Set(only) : null

  const candidates = doc.nodes
    .filter((node) => !wanted || wanted.has(node.id))
    .map((node) => ({ node, data: node.data as MediaData }))
    .filter((entry) => Boolean(entry.data.assetId))

  if (candidates.length === 0) return

  const projectId = doc.meta.id
  const updates: { id: string; expected: string | undefined; data: Record<string, unknown> }[] = []

  // Sequential on purpose: the first open of an older project may have to
  // generate derivatives for every image, and doing that in parallel decodes all
  // of them at once — the exact thing this change exists to avoid.
  for (const { node, data } of candidates) {
    const assetId = data.assetId
    if (!assetId) continue

    const record = await ensureDerivatives(assetId)
    if (!record) continue

    const blob = record.preview ?? record.blob
    if (!blob) continue

    updates.push({
      id: node.id,
      expected: data.previewUrl,
      data: {
        assetId,
        previewUrl: URL.createObjectURL(blob),
        width: record.width ?? data.width,
        height: record.height ?? data.height,
      },
    })

    // The document might have been swapped (another project opened) while the
    // derivatives were being generated. Dropping the URLs avoids handing them to
    // nodes that no longer exist.
    if (useCanvasStore.getState().doc.meta.id !== projectId) {
      for (const update of updates) releasePreview(update.data.previewUrl as string | undefined)
      return
    }
  }

  useCanvasStore.getState().applyMediaPreviews(updates)
}
