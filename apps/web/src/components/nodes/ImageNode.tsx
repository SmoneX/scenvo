/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NodeProps } from '@xyflow/react'
import {
  ChevronsUpDown,
  Crop,
  Eraser,
  Expand,
  Frame,
  ImagePlus,
  Loader2,
  Maximize2,
  Paintbrush,
  RotateCw,
  Wand2,
} from 'lucide-react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'

import {
  FULL_CROP,
  IMAGE_MODES,
  IMAGE_RESOLUTION_PRESETS,
  IMAGE_SOURCE_RESOLUTION,
  normalizeImageParams,
  outpaintSize,
  randomSeed,
  type CropRect,
  type GenerationJob,
  type ImageEditParams,
  type ImageMode,
  type ImageNodeData,
} from '@scenvo/core'

import { CropDialog } from '../CropDialog'
import { NodeShell, useStoreNode } from './NodeShell'
import { FloatingPanel, JobStrip, RefThumb } from './MediaChrome'
import { useElementSize } from '@/hooks/useElementSize'
import { useMediaImport } from '@/hooks/useMediaImport'
import { assetBlob, cropBlobToFile, cropFileName } from '@/lib/cropTool'
import { importFile, releasePreview } from '@/lib/media'
import { collectReferences, type NodeReference } from '@/lib/references'
import { useComfyStore } from '@/providers/comfy/comfyStore'
import { cancelGeneration, submitGeneration } from '@/providers/comfy/runtime'
import { useCanvasStore } from '@/store/canvasStore'
import { useI18n, useUiStore } from '@/store/uiStore'

/** Modes that cannot run without a painted area. */
function needsMask(mode: ImageMode): boolean {
  return mode === 'remove' || mode === 'inpaint'
}

/**
 * Longest side of the on-screen mask canvas, in pixels.
 *
 * The mask is stored at the picture's full resolution, but the overlay only has
 * to be as sharp as the node is big. Capping it keeps a 24-megapixel source from
 * allocating another full-size bitmap in the tab.
 */
const MASK_CANVAS_MAX = 1600

const MIN_BRUSH = 6
const MAX_BRUSH = 96

export function ImageNode(props: NodeProps) {
  const node = useStoreNode(props.id, 'image')
  const updateNodeData = useCanvasStore((s) => s.updateNodeData)
  const applyMedia = useCanvasStore((s) => s.applyMedia)
  const addLinkedNode = useCanvasStore((s) => s.addLinkedNode)
  const updateImageParams = useCanvasStore((s) => s.updateImageParams)
  const clearGeneration = useCanvasStore((s) => s.clearGeneration)
  const setSelection = useCanvasStore((s) => s.setSelection)
  // The store, not `props.selected`: React Flow only hands that prop back after
  // its selection change has round-tripped through the canvas.
  const isSelected = useCanvasStore((s) => s.selection.includes(props.id))
  const pushToast = useUiStore((s) => s.pushToast)
  const { t } = useI18n()
  const doc = useCanvasStore((s) => s.doc)
  const locale = useUiStore((s) => s.locale)
  const online = useComfyStore((s) => s.online)
  const media = useMediaImport(props.id, 'image')

  const data = (node?.data ?? {}) as ImageNodeData
  const hasImage = Boolean(data.previewUrl)
  const crop = data.crop
  const collapsed = node?.collapsed ?? false

  const [cropping, setCropping] = useState(false)
  const [producing, setProducing] = useState(false)
  const [editing, setEditing] = useState(false)
  const [painting, setPainting] = useState(false)
  const [brush, setBrush] = useState(28)
  // Seeded from the saved field so a reopened project still knows it has a mask
  // before the preview bitmap has finished decoding.
  const [maskInk, setMaskInk] = useState(() => Boolean(data.maskAssetId))
  const [submitting, setSubmitting] = useState(false)

  const maskCanvas = useRef<HTMLCanvasElement>(null)
  const maskDirty = useRef(false)
  /** Where the pointer went down, so a drag is not mistaken for a click. */
  const pressAt = useRef<{ x: number; y: number } | null>(null)

  const params = useMemo(() => normalizeImageParams(data.params), [data.params])
  const job = data.job
  const busy = job?.status === 'queued' || job?.status === 'running'
  const percent =
    busy && typeof job?.progress === 'number' ? Math.round(job.progress * 100) : null

  /**
   * Images wired into this node.
   *
   * The node's own picture is `<image1>`, so wired images start at `<image2>`;
   * when the node is empty they take their natural 1-based slots instead.
   */
  const references = useMemo(
    () =>
      node
        ? collectReferences(doc, props.id, locale).filter((ref) => ref.kind === 'image')
        : [],
    [doc, node, props.id, locale],
  )
  const ownIndex = hasImage ? 1 : 0
  const hasSource = hasImage || references.length > 0

  const metaParts: string[] = []
  if (data.width && data.height) {
    const w = Math.round((crop?.width ?? 1) * data.width)
    const h = Math.round((crop?.height ?? 1) * data.height)
    metaParts.push(`${w} × ${h}`)
    if (crop) metaParts.push(t('image.cropped'))
  }
  const meta = metaParts.length > 0 ? metaParts.join(' · ') : undefined

  /**
   * Paints the saved mask into the overlay, cropped to the visible region.
   *
   * The mask file is full-size white-on-black; the overlay is red. Converting
   * luminance to alpha is what lets the strokes sit over the picture instead of
   * covering it with the black sheet the workflow needs on the other side.
   */
  useEffect(() => {
    const canvas = maskCanvas.current
    if (!canvas) return

    const region = data.crop ?? FULL_CROP
    const sourceW = Math.max(1, Math.round(data.width ?? 0))
    const sourceH = Math.max(1, Math.round(data.height ?? 0))
    const cropW = Math.max(1, Math.round(region.width * sourceW))
    const cropH = Math.max(1, Math.round(region.height * sourceH))
    const scale = Math.min(1, MASK_CANVAS_MAX / Math.max(cropW, cropH))
    const width = Math.max(1, Math.round(cropW * scale))
    const height = Math.max(1, Math.round(cropH * scale))

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, width, height)

    const url = data.maskPreviewUrl
    setMaskInk(Boolean(url))
    maskDirty.current = false
    if (!url || !data.width || !data.height) return

    let cancelled = false
    const image = new Image()
    image.onload = () => {
      if (cancelled) return
      const tmp = document.createElement('canvas')
      tmp.width = width
      tmp.height = height
      const tctx = tmp.getContext('2d')
      if (!tctx) return

      tctx.drawImage(
        image,
        region.x * data.width!,
        region.y * data.height!,
        region.width * data.width!,
        region.height * data.height!,
        0,
        0,
        width,
        height,
      )
      const pixels = tctx.getImageData(0, 0, width, height)
      const channels = pixels.data
      for (let index = 0; index < channels.length; index += 4) {
        const ink = channels[index] ?? 0
        channels[index] = 255
        channels[index + 1] = 70
        channels[index + 2] = 70
        channels[index + 3] = Math.round(ink * 0.55)
      }
      tctx.putImageData(pixels, 0, 0)

      const live = maskCanvas.current
      const liveCtx = live?.getContext('2d')
      if (!live || !liveCtx) return
      liveCtx.clearRect(0, 0, live.width, live.height)
      liveCtx.drawImage(tmp, 0, 0)
      setMaskInk(true)
    }
    image.src = url

    return () => {
      cancelled = true
    }
  }, [collapsed, data.crop, data.height, data.maskPreviewUrl, data.width])

  /**
   * Turns the overlay strokes into the white-on-black file the workflow reads.
   *
   * The blur happens before the colour is flattened: feathered alpha on black
   * becomes a soft gray rim, which is what keeps the repaint edge from showing
   * up as a hard rectangle.
   */
  const saveMask = async (): Promise<boolean> => {
    if (!maskDirty.current) return true
    const canvas = maskCanvas.current
    if (!canvas) return false

    const width = Math.max(1, Math.round(data.width ?? 0))
    const height = Math.max(1, Math.round(data.height ?? 0))
    const region = crop ?? FULL_CROP
    const originX = Math.round(region.x * width)
    const originY = Math.round(region.y * height)
    const cropW = Math.max(1, Math.round(region.width * width))
    const cropH = Math.max(1, Math.round(region.height * height))

    try {
      const blob = await new Promise<Blob | null>((resolve) => {
        const out = document.createElement('canvas')
        out.width = width
        out.height = height
        const ctx = out.getContext('2d')
        if (!ctx) {
          resolve(null)
          return
        }

        const strokes = document.createElement('canvas')
        strokes.width = width
        strokes.height = height
        const sctx = strokes.getContext('2d')
        if (!sctx) {
          resolve(null)
          return
        }

        sctx.filter = `blur(${Math.max(2, Math.round(Math.min(width, height) * 0.008))}px)`
        sctx.drawImage(canvas, originX, originY, cropW, cropH)
        sctx.filter = 'none'
        sctx.globalCompositeOperation = 'source-in'
        sctx.fillStyle = '#fff'
        sctx.fillRect(0, 0, width, height)

        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, width, height)
        ctx.drawImage(strokes, 0, 0)
        out.toBlob((result) => resolve(result), 'image/png')
      })
      if (!blob) throw new Error(t('image.maskFailed'))

      const previous = data.maskPreviewUrl
      const imported = await importFile(
        new File([blob], 'scenvo-mask.png', { type: 'image/png' }),
      )
      updateNodeData(
        props.id,
        { maskAssetId: imported.assetId, maskPreviewUrl: imported.previewUrl },
        { label: 'Save mask' },
      )
      if (previous) releasePreview(previous)
      maskDirty.current = false
      setMaskInk(true)
      return true
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('image.maskFailed'), 'error')
      return false
    }
  }

  const saveMaskIfDirty = async (): Promise<boolean> => {
    if (!maskDirty.current) return true
    return saveMask()
  }

  const clearMask = () => {
    const canvas = maskCanvas.current
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)

    const previous = data.maskPreviewUrl
    updateNodeData(
      props.id,
      { maskAssetId: undefined, maskPreviewUrl: undefined },
      { label: 'Clear mask' },
    )
    if (previous) releasePreview(previous)
    maskDirty.current = false
    setMaskInk(false)
  }

  const changeMode = (mode: ImageMode) => {
    if (mode === params.mode) return
    void saveMaskIfDirty()
    setPainting(false)
    updateImageParams(props.id, { mode })
  }

  const closePanel = () => {
    setPainting(false)
    setEditing(false)
    void saveMaskIfDirty()
  }

  /**
   * Folds when attention moves elsewhere.
   *
   * Selecting another node, or clicking the canvas, means the panel is no
   * longer what is being looked at. Opening the panel selects the node first,
   * so opening is never mistaken for losing selection.
   */
  useEffect(() => {
    if (isSelected || !editing) return
    setEditing(false)
    setPainting(false)
    void saveMaskIfDirty()
    // Selection is the trigger; the mask helper reads the latest render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSelected])

  const toggleEditing = () => {
    if (editing) {
      closePanel()
      return
    }
    // Opening is also selecting: without it the close-on-deselect rule above
    // would shut the panel in the same gesture.
    if (!isSelected) setSelection([props.id])
    setEditing(true)
  }

  /**
   * Recorded on `window` in the capture phase, not on the node.
   *
   * React Flow stops propagation on `pointerdown` to start its own drag, so a
   * handler on the node never runs.
   */
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      pressAt.current = { x: event.clientX, y: event.clientY }
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [])

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const press = pressAt.current
    pressAt.current = null
    // A press that travelled is a drag, not a click.
    if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return

    const target = event.target as HTMLElement | null
    if (
      target?.closest(
        'button, a, input, textarea, select, canvas, [role="slider"], [data-media-panel]',
      )
    ) {
      return
    }

    // An empty card has no workflow to open yet; a click asks for a picture. The
    // whole surface is the target, and a press that travelled is a drag. The
    // border is the exception: it is the workbench gesture on every node, so it
    // opens the panel instead of a file dialog, empty or not.
    if (!hasImage && !target?.closest('[data-node-frame]')) {
      void media.browse()
      return
    }

    toggleEditing()
  }

  /**
   * Writes the crop to a new asset and a new node, wired to this one.
   *
   * The long edge scales with the crop, so a 320px thumbnail is cropped at
   * thumbnail quality; the store keeps the original blob, which is what
   * `assetBlob` reads, so the output is always source resolution.
   */
  const produce = async (nextCrop: CropRect) => {
    if (!node) return
    setProducing(true)
    try {
      const blob = await assetBlob(data.assetId)
      const file = await cropBlobToFile(blob, nextCrop, cropFileName(data.fileName))
      const imported = await importFile(file)

      addLinkedNode(
        node.id,
        'image',
        { x: node.position.x + node.size.width + 72, y: node.position.y },
        {
          assetId: imported.assetId,
          previewUrl: imported.previewUrl,
          fileName: imported.name,
          mime: imported.mime,
          width: imported.width,
          height: imported.height,
          fit: 'contain',
          alt: data.alt ?? '',
        },
      )

      setCropping(false)
      pushToast(t('image.cropDone'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('image.cropFailed'), 'error')
    } finally {
      setProducing(false)
    }
  }

  const generate = async () => {
    if (needsMask(params.mode)) {
      if (!maskInk) {
        pushToast(t('image.needMask'), 'error')
        return
      }
      if (!(await saveMask())) return
    } else {
      void saveMaskIfDirty()
    }

    setSubmitting(true)
    try {
      const result = await submitGeneration(props.id)
      if (!result.ok) {
        pushToast(result.message, 'error')
        return
      }
      pushToast(t('image.queuedToast'), 'info')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <NodeShell
        rfProps={props}
        nodeType="image"
        title={node?.title ?? data.fileName ?? t('node.image')}
        icon={<ImagePlus size={11} />}
        flush
        meta={meta}
        busy={busy}
        progress={job?.progress ?? 0}
        // Drop target for the whole node: on an empty node this fills it, on a
        // filled one it replaces the picture.
        onFileDrop={(file) => void media.accept(file)}
        onClick={handleClick}
        frameClick
        overlay={
          editing ? (
            <ImageWorkflowPanel
              nodeId={props.id}
              params={params}
              onChange={(patch) => updateImageParams(props.id, patch)}
              onModeChange={changeMode}
              prompt={data.prompt ?? ''}
              onPromptChange={(prompt) =>
                updateNodeData(
                  props.id,
                  { prompt },
                  { coalesceKey: `iprompt:${props.id}`, label: 'Edit prompt' },
                )
              }
              ownToken={hasImage ? '<image1>' : null}
              ownPreviewUrl={data.previewUrl}
              ownIndex={ownIndex}
              references={references}
              hasSource={hasSource}
              sourceSize={
                data.width && data.height
                  ? { width: data.width, height: data.height }
                  : undefined
              }
              maskInk={maskInk}
              painting={painting}
              brush={brush}
              onTogglePaint={() => setPainting((open) => !open)}
              onClearMask={clearMask}
              onBrushChange={setBrush}
              job={job}
              online={online}
              percent={percent}
              submitting={submitting}
              onGenerate={() => void generate()}
              onCancel={() => job?.promptId && void cancelGeneration(job.promptId)}
              onClear={() => clearGeneration(props.id)}
              onClose={closePanel}
            />
          ) : null
        }
        headerRight={
          <>
            <button
              type="button"
              data-action="image-edit"
              aria-expanded={editing}
              className={`nodrag flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-surface-2 ${
                editing ? 'text-kind-image' : 'text-ink-2 hover:text-ink-1'
              }`}
              onClick={toggleEditing}
              title={t('image.edit')}
              aria-label={t('image.edit')}
            >
              <Wand2 size={10} />
            </button>
            {hasImage ? (
              <>
                <button
                  type="button"
                  data-action="image-fit-frame"
                  className="nodrag flex h-5 w-5 items-center justify-center rounded text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink-1"
                  // Empty patch on purpose: `applyMedia` derives the frame from the
                  // dimensions and crop already on the node, so re-fitting is the
                  // same write as loading a file.
                  onClick={() => applyMedia(props.id, {}, { label: 'Fit node to picture' })}
                  title={t('image.fitFrame')}
                  aria-label={t('image.fitFrame')}
                >
                  <Frame size={10} />
                </button>
                <button
                  type="button"
                  className="nodrag flex h-5 w-5 items-center justify-center rounded text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink-1"
                  onClick={() =>
                    updateNodeData(props.id, {
                      fit: data.fit === 'cover' ? 'contain' : 'cover',
                    })
                  }
                  title={data.fit === 'cover' ? t('image.fit') : t('image.fill')}
                  aria-label={t('image.fitToggle')}
                >
                  <Maximize2 size={10} />
                </button>
                <button
                  type="button"
                  data-action="crop-image"
                  className="nodrag flex h-5 w-5 items-center justify-center rounded text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink-1"
                  onClick={() => setCropping(true)}
                  title={t('image.crop')}
                  aria-label={t('image.crop')}
                >
                  <Crop size={10} />
                </button>
              </>
            ) : null}
          </>
        }
      >
        {hasImage ? (
          <ImageCanvas
            src={data.previewUrl ?? ''}
            alt={data.alt ?? data.fileName ?? ''}
            fit={data.fit ?? 'contain'}
            rotation={data.rotation ?? 0}
            flipX={data.flipX ?? false}
            flipY={data.flipY ?? false}
            crop={crop}
            imageWidth={data.width ?? 0}
            imageHeight={data.height ?? 0}
            mask={{
              canvasRef: maskCanvas,
              painting,
              brush,
              onInk: () => {
                maskDirty.current = true
                setMaskInk(true)
              },
            }}
          />
        ) : (
          <div
            className="flex h-full w-full cursor-pointer flex-col items-center justify-center
              gap-2 rounded-md text-center transition-colors hover:bg-surface-2/40"
          >
            {media.busy ? (
              <Loader2 size={20} className="animate-spin text-kind-image" />
            ) : (
              <ImagePlus size={20} className="text-ink-3" />
            )}
            <span className="text-[11.5px] text-ink-2">{t('node.image.empty')}</span>
            <span className="text-2xs text-ink-3">{t('node.image.emptyHint')}</span>
          </div>
        )}
      </NodeShell>

      {hasImage ? (
        <CropDialog
          open={cropping}
          imageUrl={data.previewUrl ?? ''}
          imageWidth={data.width ?? 1}
          imageHeight={data.height ?? 1}
          initialCrop={crop}
          busy={producing}
          onCancel={() => setCropping(false)}
          onApply={(next) => {
            // Through `applyMedia` so the frame follows the crop: cutting a
            // landscape photo down to a portrait slice should give a portrait
            // node, not a portrait picture inside a wide box.
            applyMedia(props.id, { crop: next }, { label: 'Crop image' })
            setCropping(false)
          }}
          onProduce={(next) => void produce(next)}
        />
      ) : null}
    </>
  )
}

/**
 * The mode switcher, prompt, mask paint and the two workflow controls, in a
 * panel beside the node.
 *
 * All four modes share one model and one step count, so they share one panel
 * and one generate button. The prompt addresses images by the workflow's own
 * `<imageN>` convention, so the chips insert tokens rather than free text: a
 * token typed by hand with the wrong number silently edits the wrong picture.
 */
function ImageWorkflowPanel({
  nodeId,
  params,
  onChange,
  onModeChange,
  prompt,
  onPromptChange,
  ownToken,
  ownPreviewUrl,
  ownIndex,
  references,
  hasSource,
  sourceSize,
  maskInk,
  painting,
  brush,
  onTogglePaint,
  onClearMask,
  onBrushChange,
  job,
  online,
  percent,
  submitting,
  onGenerate,
  onCancel,
  onClear,
  onClose,
}: {
  nodeId: string
  params: ImageEditParams
  onChange: (patch: Partial<ImageEditParams>) => void
  onModeChange: (mode: ImageMode) => void
  prompt: string
  onPromptChange: (prompt: string) => void
  ownToken: string | null
  ownPreviewUrl?: string
  ownIndex: number
  references: NodeReference[]
  hasSource: boolean
  sourceSize?: { width: number; height: number }
  maskInk: boolean
  painting: boolean
  brush: number
  onTogglePaint: () => void
  onClearMask: () => void
  onBrushChange: (brush: number) => void
  job?: GenerationJob
  online: boolean
  percent: number | null
  submitting: boolean
  onGenerate: () => void
  onCancel: () => void
  onClear: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const area = useRef<HTMLTextAreaElement | null>(null)
  const [promptExpanded, setPromptExpanded] = useState(false)
  const mode = params.mode
  const busy = job?.status === 'queued' || job?.status === 'running'
  const masked = needsMask(mode)
  // edit and inpaint are instructions; outpaint and remove carry a fixed half
  // that the builder appends, so their own text is optional.
  const promptRequired = mode === 'edit' || mode === 'inpaint'

  const insertToken = (token: string) => {
    const element = area.current
    const start = element?.selectionStart ?? prompt.length
    const end = element?.selectionEnd ?? start
    onPromptChange(`${prompt.slice(0, start)}${token}${prompt.slice(end)}`)

    const caret = start + token.length
    requestAnimationFrame(() => {
      element?.focus()
      element?.setSelectionRange(caret, caret)
    })
  }

  const padded =
    sourceSize && sourceSize.width > 0 && sourceSize.height > 0
      ? outpaintSize(sourceSize, params.pad)
      : null

  // Collapsed the field follows its text up to nine lines and then scrolls;
  // expanded it holds a paragraph whether or not it is full. Same rule as the
  // video prompt, because these two panels are read the same way.
  useEffect(() => {
    const element = area.current
    if (!element) return

    if (promptExpanded) {
      element.style.height = '320px'
      return
    }

    element.style.height = '0px'
    element.style.height = `${Math.min(168, Math.max(46, element.scrollHeight))}px`
  }, [prompt, promptExpanded])

  return (
    <FloatingPanel
      title={t('image.workflowTitle')}
      icon={<Wand2 size={11} className="text-kind-image" />}
      testId="image-edit"
      nodeId={nodeId}
      width={312}
      placement="below"
      footer={
        <>
          {job ? (
            <JobStrip
              job={job}
              online={online}
              percent={percent}
              onCancel={onCancel}
              onClear={onClear}
            />
          ) : null}
          {masked && !maskInk ? (
            <p className="mt-1.5 text-[9px] leading-tight text-kind-danger">{t('image.needMask')}</p>
          ) : null}
          <button
            type="button"
            data-action="image-generate"
            className={`nodrag flex h-7 w-full items-center justify-center gap-1.5 rounded
              bg-kind-image/15 text-[11px] font-medium text-kind-image transition-colors
              hover:bg-kind-image/25 disabled:opacity-50 ${job ? 'mt-2' : ''}`}
            onClick={onGenerate}
            disabled={busy || submitting || !hasSource || (masked && !maskInk)}
          >
            {busy || submitting ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Wand2 size={12} />
            )}
            {busy
              ? percent !== null
                ? `${t('image.generating')} ${percent}%`
                : t('image.generating')
              : t('image.generate')}
          </button>
        </>
      }
      onClose={onClose}
    >
      <p className="mb-1 text-[9px] uppercase tracking-wider text-ink-3">{t('image.mode')}</p>
      <div className="mb-2 grid grid-cols-2 gap-1">
        {IMAGE_MODES.map((entry) => (
          <button
            key={entry}
            type="button"
            data-image-mode={entry}
            aria-pressed={mode === entry}
            className={`flex h-7 items-center justify-center gap-1 rounded border text-[9.5px]
              transition-colors ${
                mode === entry
                  ? 'border-kind-image/60 bg-kind-image/15 text-kind-image'
                  : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1'
              }`}
            onClick={() => onModeChange(entry)}
          >
            <ModeIcon mode={entry} />
            {t(`image.mode.${entry}`)}
          </button>
        ))}
      </div>

      <div className="mb-1 flex shrink-0 items-center justify-between">
        <span className="text-[9px] uppercase tracking-wider text-ink-3">
          {t(`image.prompt.${mode}`)}
          {!promptRequired ? (
            <span className="ml-1 normal-case text-ink-3">· {t('image.optional')}</span>
          ) : null}
        </span>
        <button
          type="button"
          data-action="image-prompt-expand"
          aria-expanded={promptExpanded}
          className="nodrag flex h-4 items-center gap-0.5 rounded px-1 text-[9px] text-ink-3
            transition-colors hover:bg-surface-2 hover:text-ink-1"
          onClick={() => setPromptExpanded((open) => !open)}
          title={promptExpanded ? t('video.promptCollapse') : t('video.promptExpand')}
        >
          {promptExpanded ? <ChevronsUpDown size={10} /> : <Maximize2 size={10} />}
          {promptExpanded ? t('video.promptCollapse') : t('video.promptExpand')}
        </button>
      </div>
      <textarea
        ref={area}
        data-image-prompt
        rows={2}
        className="nodrag nowheel mb-1.5 w-full resize-none rounded border border-line
          bg-surface-2/40 px-2 py-1 text-[11px] leading-snug text-ink-1 outline-none
          placeholder:text-ink-3 focus:border-kind-image/70"
        value={prompt}
        placeholder={t(`image.placeholder.${mode}`)}
        spellCheck={false}
        onChange={(event) => onPromptChange(event.target.value)}
        onKeyDown={(event) => event.stopPropagation()}
      />

      {mode === 'outpaint' || mode === 'remove' ? (
        <p className="-mt-0.5 mb-1.5 rounded border border-line bg-surface-2/40 px-1.5 py-1 text-[9px] leading-snug text-ink-3">
          {t(`image.baseHint.${mode}`)}
        </p>
      ) : null}

      {/* references: the node's own picture first, then whatever is wired in */}
      <div className="mb-2 flex flex-wrap items-center gap-1">
        {ownToken ? (
          <button
            type="button"
            data-ref-chip="image1"
            className="flex items-center gap-1 rounded border border-line px-1 py-0.5
              text-[9.5px] tabular-nums text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink-1"
            onPointerDown={(event) => {
              event.preventDefault()
              insertToken(ownToken)
            }}
          >
            {ownPreviewUrl ? (
              <img
                src={ownPreviewUrl}
                alt=""
                className="h-[18px] w-[18px] rounded-sm object-cover"
                draggable={false}
              />
            ) : null}
            {ownToken}
          </button>
        ) : null}
        {references.map((ref) => {
          const token = `<image${ownIndex + ref.index}>`
          return (
            <button
              key={`${ref.nodeId}-${token}`}
              type="button"
              data-ref-chip={`image${ownIndex + ref.index}`}
              title={ref.title}
              className="flex items-center gap-1 rounded border border-line px-1 py-0.5
                text-[9.5px] tabular-nums text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink-1"
              onPointerDown={(event) => {
                event.preventDefault()
                insertToken(token)
              }}
            >
              <RefThumb reference={ref} size={18} />
              {token}
            </button>
          )
        })}
      </div>

      {!hasSource ? (
        <p className="mb-2 rounded border border-dashed border-line-strong px-1.5 py-1 text-[9.5px] text-ink-3">
          {t('image.needSource')}
        </p>
      ) : null}

      {mode === 'outpaint' ? (
        <>
          <div className="mb-1 flex items-baseline justify-between">
            <span className="text-[9px] uppercase tracking-wider text-ink-3">{t('image.pad')}</span>
            {padded ? (
              <span data-pad-size className="text-[9.5px] tabular-nums text-ink-2">
                {padded.width} × {padded.height}
              </span>
            ) : null}
          </div>
          <div className="mb-2 grid grid-cols-4 gap-1">
            {(['left', 'top', 'right', 'bottom'] as const).map((side) => (
              <label key={side} className="flex flex-col items-center gap-0.5">
                <input
                  data-pad={side}
                  type="number"
                  min={0}
                  max={200}
                  step={1}
                  value={params.pad[side]}
                  onChange={(event) => {
                    const raw = event.target.value.trim()
                    onChange({
                      pad: { ...params.pad, [side]: raw === '' ? 0 : Number(raw) },
                    })
                  }}
                  className="h-5 w-full rounded border border-line bg-surface-2/40 px-1 text-center
                    text-[10.5px] tabular-nums text-ink-1 outline-none focus:border-kind-image/70"
                  aria-label={t(`image.pad.${side}`)}
                />
                <span className="text-[8.5px] text-ink-3">{t(`image.pad.${side}`)}</span>
              </label>
            ))}
          </div>
        </>
      ) : null}

      {masked ? (
        <>
          <div className="mb-1 flex items-baseline justify-between">
            <span className="text-[9px] uppercase tracking-wider text-ink-3">{t('image.mask')}</span>
            <span
              data-mask-state={maskInk ? 'painted' : 'empty'}
              className={`text-[9.5px] ${maskInk ? 'text-kind-image' : 'text-ink-3'}`}
            >
              {maskInk ? t('image.maskReady') : t('image.maskEmpty')}
            </span>
          </div>
          <div className="mb-1.5 flex gap-1">
            <button
              type="button"
              data-action="image-mask-paint"
              aria-pressed={painting}
              className={`flex h-6 flex-1 items-center justify-center gap-1 rounded border text-[9.5px]
                transition-colors ${
                  painting
                    ? 'border-kind-image/60 bg-kind-image/15 text-kind-image'
                    : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1'
                }`}
              onClick={onTogglePaint}
            >
              <Paintbrush size={10} />
              {painting ? t('image.maskStop') : t('image.maskPaint')}
            </button>
            <button
              type="button"
              data-action="image-mask-clear"
              className="flex h-6 items-center justify-center gap-1 rounded border border-line px-1.5
                text-[9.5px] text-ink-2 transition-colors hover:bg-surface-2 hover:text-kind-danger
                disabled:opacity-50"
              onClick={onClearMask}
              disabled={!maskInk}
            >
              <Eraser size={10} />
              {t('image.maskClear')}
            </button>
          </div>
          <div className="mb-1 flex items-center gap-1.5">
            <span className="shrink-0 text-[9px] text-ink-3">{t('image.maskBrush')}</span>
            <input
              data-brush
              type="range"
              className="h-1 min-w-0 flex-1 cursor-pointer accent-[#C2C4C9]"
              min={MIN_BRUSH}
              max={MAX_BRUSH}
              step={2}
              value={brush}
              onChange={(event) => onBrushChange(Number(event.target.value))}
              aria-label={t('image.maskBrush')}
            />
            <span
              data-brush-value
              className="w-5 shrink-0 text-right text-[9.5px] tabular-nums text-ink-3"
            >
              {brush}
            </span>
          </div>
          <p className="mb-2 text-[9px] leading-snug text-ink-3">{t('image.maskHint')}</p>
        </>
      ) : null}

      <p className="mb-1 text-[9px] uppercase tracking-wider text-ink-3">
        {t('image.resolution')}
      </p>
      <div className="mb-2 grid grid-cols-5 gap-1">
        <button
          type="button"
          data-resolution="source"
          aria-pressed={params.resolution === IMAGE_SOURCE_RESOLUTION}
          className={`h-7 rounded border text-[9.5px] tabular-nums transition-colors ${
            params.resolution === IMAGE_SOURCE_RESOLUTION
              ? 'border-kind-image/60 bg-kind-image/15 text-kind-image'
              : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1'
          }`}
          onClick={() => onChange({ resolution: IMAGE_SOURCE_RESOLUTION })}
        >
          {t('image.sourceSize')}
        </button>
        {IMAGE_RESOLUTION_PRESETS.map((preset) => (
          <button
            key={preset.value}
            type="button"
            data-resolution={preset.value}
            aria-pressed={params.resolution === preset.value}
            className={`h-7 rounded border text-[9.5px] tabular-nums transition-colors ${
              params.resolution === preset.value
                ? 'border-kind-image/60 bg-kind-image/15 text-kind-image'
                : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1'
            }`}
            onClick={() => onChange({ resolution: preset.value })}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1.5">
        <span className="flex-1 text-[9px] uppercase tracking-wider text-ink-3">
          {t('video.seed')}
        </span>
        <input
          data-seed-input
          type="number"
          min={0}
          step={1}
          value={params.seed ?? ''}
          placeholder={t('video.randomSeed')}
          onChange={(event) => {
            const raw = event.target.value.trim()
            onChange({ seed: raw === '' ? null : Number(raw) })
          }}
          className="h-5 w-[92px] rounded border border-line bg-surface-2/40 px-1 text-right
            text-[10.5px] tabular-nums text-ink-1 outline-none focus:border-kind-image/70"
          aria-label={t('video.seed')}
        />
        <button
          type="button"
          data-action="roll-seed"
          className="flex h-5 w-5 items-center justify-center rounded border border-line
            text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink-1"
          onClick={() => onChange({ seed: randomSeed() })}
          title={t('video.randomSeed')}
          aria-label={t('video.randomSeed')}
        >
          <RotateCw size={10} />
        </button>
      </div>
    </FloatingPanel>
  )
}

function ModeIcon({ mode }: { mode: ImageMode }) {
  switch (mode) {
    case 'edit':
      return <Wand2 size={10} />
    case 'outpaint':
      return <Expand size={10} />
    case 'remove':
      return <Eraser size={10} />
    case 'inpaint':
      return <Paintbrush size={10} />
  }
}

interface MaskPaint {
  canvasRef: RefObject<HTMLCanvasElement>
  painting: boolean
  /** Brush diameter in screen pixels. */
  brush: number
  onInk: () => void
}

interface ImageCanvasProps {
  src: string
  alt: string
  fit: 'contain' | 'cover'
  rotation: 0 | 90 | 180 | 270
  flipX: boolean
  flipY: boolean
  crop?: CropRect
  imageWidth: number
  imageHeight: number
  mask: MaskPaint
}

/**
 * Renders the image with its crop and view transform applied.
 *
 * The box is measured rather than assumed: a node can be resized to any shape,
 * and the only way to keep a crop at its own aspect while staying inside that
 * box is to compute the fit from real pixels. Layout is then a plain
 * scale-and-offset — no `object-fit` guesswork, which cannot express "show this
 * sub-rectangle".
 *
 * A quarter turn swaps the box's width and height, because sizing to the
 * container first and rotating afterwards clips two of the four edges.
 */
function ImageCanvas({
  src,
  alt,
  fit,
  rotation,
  flipX,
  flipY,
  crop,
  imageWidth,
  imageHeight,
  mask,
}: ImageCanvasProps) {
  const [ref, size] = useElementSize<HTMLDivElement>()

  const region = crop ?? FULL_CROP
  const sourceW = imageWidth > 0 ? imageWidth : 1
  const sourceH = imageHeight > 0 ? imageHeight : 1

  // The cropped region, in source pixels.
  const cropW = region.width * sourceW
  const cropH = region.height * sourceH

  const quarterTurn = rotation === 90 || rotation === 270
  const availableW = quarterTurn ? size.height : size.width
  const availableH = quarterTurn ? size.width : size.height

  const scale =
    availableW > 0 && availableH > 0
      ? fit === 'cover'
        ? Math.max(availableW / cropW, availableH / cropH)
        : Math.min(availableW / cropW, availableH / cropH)
      : 0

  const boxW = cropW * scale
  const boxH = cropH * scale

  const transform = [
    `rotate(${rotation}deg)`,
    flipX ? 'scaleX(-1)' : '',
    flipY ? 'scaleY(-1)' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden bg-black/15">
      {scale > 0 ? (
        <div
          className="absolute overflow-hidden"
          style={{
            width: boxW,
            height: boxH,
            left: '50%',
            top: '50%',
            translate: '-50% -50%',
            transform,
          }}
        >
          <img
            src={src}
            alt={alt}
            className="drag-none pointer-events-none absolute select-none"
            style={{
              // The image is laid out full-size inside the box and shifted so
              // the crop's origin lands at the box's top-left corner.
              width: boxW / region.width,
              height: boxH / region.height,
              left: -(region.x / region.width) * boxW,
              top: -(region.y / region.height) * boxH,
              maxWidth: 'none',
            }}
            draggable={false}
          />
          <MaskLayer mask={mask} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * Brush strokes drawn straight onto the picture.
 *
 * `offsetX` is already in the canvas' own untransformed space, so a rotated or
 * flipped node still paints under the cursor. Coordinates are scaled from CSS
 * pixels to the canvas' capped bitmap, and the brush is measured in screen
 * pixels so its size does not change with the source resolution.
 */
function MaskLayer({ mask }: { mask: MaskPaint }) {
  const drawing = useRef(false)
  const last = useRef<{ x: number; y: number } | null>(null)

  const localPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget
    const ratio = canvas.width / Math.max(1, canvas.clientWidth)
    return { x: event.nativeEvent.offsetX * ratio, y: event.nativeEvent.offsetY * ratio }
  }

  const stroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const canvas = mask.canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const ratio = canvas.width / Math.max(1, canvas.clientWidth)
    const radius = Math.max(1, (mask.brush * ratio) / 2)
    ctx.strokeStyle = 'rgba(255,72,72,0.7)'
    ctx.fillStyle = 'rgba(255,72,72,0.7)'
    ctx.lineWidth = radius * 2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
    if (from.x === to.x && from.y === to.y) {
      ctx.beginPath()
      ctx.arc(to.x, to.y, radius, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  return (
    <canvas
      ref={mask.canvasRef}
      data-mask-canvas
      className={`nodrag nowheel absolute inset-0 h-full w-full ${
        mask.painting ? 'cursor-crosshair' : 'pointer-events-none'
      }`}
      style={{ touchAction: 'none' }}
      onPointerDown={(event) => {
        if (!mask.painting) return
        event.preventDefault()
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        drawing.current = true
        const point = localPoint(event)
        last.current = point
        stroke(point, point)
        mask.onInk()
      }}
      onPointerMove={(event) => {
        if (!mask.painting || !drawing.current) return
        event.preventDefault()
        event.stopPropagation()
        const point = localPoint(event)
        if (last.current) stroke(last.current, point)
        last.current = point
      }}
      onPointerUp={(event) => {
        if (drawing.current) {
          event.stopPropagation()
          drawing.current = false
          last.current = null
        }
      }}
      onPointerCancel={() => {
        drawing.current = false
        last.current = null
      }}
    />
  )
}
