/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Video node.
 *
 * The node stays quiet until you need it: a preview stage, the prompt, and one
 * line of controls. Everything that shapes the render — aspect ratio, resolution,
 * duration, steps, seed — lives in a panel that opens on click, because eight
 * ratios and four resolutions permanently on screen is noise for the ninety
 * percent of the time you are not adjusting them.
 *
 * One input, one output. Anything wired in is sorted by its own type and given
 * the next slot of that kind in the workflow, which is also what fixes the
 * `@图片1` numbering in the prompt.
 */

import type { NodeProps } from '@xyflow/react'
import {
  ChevronDown,
  ChevronsUpDown,
  Clapperboard,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Music,
  Play,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import {
  DURATION_PRESETS,
  LANDSCAPE_RATIOS,
  NODE_SPECS,
  MAX_DURATION,
  MIN_DURATION,
  PORTRAIT_RATIOS,
  RESOLUTION_PRESETS,
  STEPS_DEFAULT,
  STEP_RANGE,
  durationToFrames,
  isExtendedDuration,
  normalizeParams,
  randomSeed,
  ratioLabel,
  ratioName,
  ratioParts,
  resolveOutputSize,
  type AspectRatio,
  type VideoGenerationParams,
  type VideoNodeData,
} from '@scenvo/core'

import { NodeShell, useStoreNode } from './NodeShell'
import { useMediaImport } from '@/hooks/useMediaImport'
import { collectReferences, type NodeReference } from '@/lib/references'
import { formatDuration } from '@/lib/media'
import { useComfyStore } from '@/providers/comfy/comfyStore'
import { cancelGeneration, submitGeneration } from '@/providers/comfy/runtime'
import { useCanvasStore } from '@/store/canvasStore'
import { useI18n, useUiStore } from '@/store/uiStore'

/**
 * Height a video node grows to when its prompt is expanded.
 *
 * Chosen so a paragraph-length prompt fits without scrolling next to the stage
 * and the controls, rather than derived from anything — the stage above it is
 * flexible, so the extra space lands where it is useful.
 */
const PROMPT_EXPANDED_HEIGHT = 720

export function VideoNode(props: NodeProps) {
  const node = useStoreNode(props.id, 'video')
  const doc = useCanvasStore((s) => s.doc)
  const runningNodeId = useCanvasStore((s) => s.runningNodeId)
  const updateNodeData = useCanvasStore((s) => s.updateNodeData)
  const updateVideoParams = useCanvasStore((s) => s.updateVideoParams)
  const clearGeneration = useCanvasStore((s) => s.clearGeneration)
  const resizeNode = useCanvasStore((s) => s.resizeNode)
  const locale = useUiStore((s) => s.locale)
  const pushToast = useUiStore((s) => s.pushToast)
  const online = useComfyStore((s) => s.online)
  const { t } = useI18n()
  const media = useMediaImport(props.id, 'video')
  const [paramsOpen, setParamsOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [promptExpanded, setPromptExpanded] = useState(false)

  /**
   * The node's height before the prompt was expanded.
   *
   * Kept so collapsing restores what the user had rather than snapping to a
   * default they never chose — a node resized taller by hand should come back
   * taller.
   */
  const heightBeforeExpand = useRef<number | null>(null)

  /** Where the pointer went down, so a drag is not mistaken for a click. */
  const pressAt = useRef<{ x: number; y: number } | null>(null)

  /**
   * Recorded on `window` in the capture phase, not on the node.
   *
   * React Flow stops propagation on `pointerdown` to start its own drag, so a
   * handler on the node never runs — the position stayed null, the guard below
   * saw "no movement", and dragging the node closed the panel.
   */
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      pressAt.current = { x: event.clientX, y: event.clientY }
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [])

  const data = (node?.data ?? {}) as VideoNodeData
  const hasVideo = Boolean(data.previewUrl)
  const params = useMemo(() => normalizeParams(data.params), [data.params])
  const output = resolveOutputSize(params.aspectRatio, params.megapixels)
  const job = data.job
  const busy = job?.status === 'queued' || job?.status === 'running'
  const isRunningHere = runningNodeId === props.id

  const references = useMemo(
    () => (node ? collectReferences(doc, props.id, locale) : []),
    [doc, node, props.id, locale],
  )

  const metaParts: string[] = []
  if (hasVideo && data.duration) metaParts.push(formatDuration(data.duration))
  if (hasVideo && data.width && data.height) metaParts.push(`${data.width}×${data.height}`)
  if (!hasVideo) {
    metaParts.push(`${ratioLabel(params.aspectRatio)} · ${output.width}×${output.height}`)
    metaParts.push(`${params.duration}s · ${params.steps} ${t('video.stepsShort')}`)
  }
  const meta = metaParts.join(' · ')

  /**
   * Percentage of the current job, or null when nothing is running.
   *
   * A render is minutes long and the only question anyone asks in that time is
   * "how far along". The thin bar under the header answers that at a glance but
   * cannot be read precisely; the number can.
   */
  const percent =
    busy && typeof job?.progress === 'number' ? Math.round(job.progress * 100) : null

  /**
   * Height of the preview stage, in pixels.
   *
   * This used to be `flex-1`, which made the stage absorb every spare pixel — so
   * expanding the prompt grew the *video* and left the prompt at its 168px cap.
   * The stage is now sized from the output aspect ratio and capped to a fraction
   * of the node, so the space freed by expanding goes where the expand button is.
   */
  const nodeWidth = node?.size.width ?? NODE_SPECS.video.size.width
  const nodeHeight = node?.size.height ?? NODE_SPECS.video.size.height
  const aspect = output.width / Math.max(1, output.height)
  const stageHeight = Math.max(
    96,
    Math.min(
      Math.round(nodeWidth / aspect),
      // A collapsed node is mostly picture; an expanded one is mostly prompt.
      Math.round(nodeHeight * (promptExpanded ? 0.34 : 0.52)),
    ),
  )

  /** Grows and shrinks the node so the prompt has room to be written in. */
  const togglePrompt = () => {
    const target = node
    if (!target) return
    const expanded = !promptExpanded

    if (expanded) {
      heightBeforeExpand.current = target.size.height
      // Enough for a long shot description plus the controls below it, and never
      // smaller than what is already there.
      resizeNode(props.id, {
        width: target.size.width,
        height: Math.max(target.size.height, PROMPT_EXPANDED_HEIGHT),
      })
    } else {
      resizeNode(props.id, {
        width: target.size.width,
        height: heightBeforeExpand.current ?? NODE_SPECS.video.size.height,
      })
      heightBeforeExpand.current = null
    }

    setPromptExpanded(expanded)
  }

  const generate = async () => {
    setSubmitting(true)
    try {
      const result = await submitGeneration(props.id)
      if (!result.ok) {
        pushToast(result.message, 'error')
        return
      }
      pushToast(t('video.queuedToast'), 'info')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <NodeShell
      rfProps={props}
      nodeType="video"
      title={node?.title ?? data.fileName ?? t('node.video')}
      icon={<Film size={11} />}
      flush
      meta={meta}
      busy={busy}
      progress={job?.progress ?? 0}
      // The whole node accepts a file, so a clip can be dropped on it whether or
      // not it already holds one.
      onFileDrop={(file) => void media.accept(file)}
      headerRight={
        hasVideo ? (
          <button
            type="button"
            className="nodrag flex h-5 w-5 items-center justify-center rounded text-ink-2 transition-colors hover:bg-black/10 hover:text-ink-1"
            onClick={() => updateNodeData(props.id, { muted: !data.muted })}
            title={data.muted ? t('video.unmute') : t('video.mute')}
            aria-label={data.muted ? t('video.unmute') : t('video.mute')}
          >
            {data.muted ? <VolumeX size={10} /> : <Volume2 size={10} />}
          </button>
        ) : null
      }
      overlay={
        paramsOpen ? (
          <ParamsPanel
            params={params}
            onChange={(patch) => updateVideoParams(props.id, patch)}
            onClose={() => setParamsOpen(false)}
          />
        ) : null
      }
    >
      <div
        className="flex h-full w-full flex-col"
        onClick={(event) => {
          if (!paramsOpen) return

          /**
           * Clicking the node closes the parameter panel.
           *
           * The `pressAt` comparison is what keeps a drag from counting: a click
           * fires after a drag that started and ended on the same element, so
           * without it, moving the node would dismiss the panel as a side effect.
           */
          const start = pressAt.current
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return

          const target = event.target as HTMLElement
          if (target.closest('[data-video-params-panel]')) return
          if (target.closest('[data-action="video-params"]')) return
          setParamsOpen(false)
        }}
      >
        {/* --- stage --------------------------------------------------- */}
        {hasVideo ? (
          <div
            data-video-stage
            className="shrink-0 bg-black"
            style={{ height: stageHeight }}
          >
            <video
              src={data.previewUrl}
              className="nodrag h-full w-full object-contain"
              controls
              muted={data.muted ?? true}
              loop={data.loop ?? true}
              playsInline
              preload="metadata"
            />
          </div>
        ) : (
          <div
            data-video-stage
            className="flex shrink-0 items-center justify-center px-2 pt-2"
            style={{ height: stageHeight, background: 'var(--surface-2)' }}
          >
            <div
              className="flex max-h-full items-center justify-center rounded border border-dashed border-line-strong transition-colors"
              style={{
                aspectRatio: `${output.width} / ${output.height}`,
                width: output.width >= output.height ? '100%' : 'auto',
                height: output.width >= output.height ? 'auto' : '100%',
                maxWidth: '100%',
                maxHeight: '100%',
                background: 'rgba(127,127,127,.06)',
                borderColor: isRunningHere ? '#F2A65A' : undefined,
              }}
            >
              <div className="flex flex-col items-center gap-0.5 text-center">
                {busy ? (
                  <Loader2 size={16} className="animate-spin text-kind-video" />
                ) : (
                  <Clapperboard size={16} className="text-ink-3" />
                )}
                <span className="text-[10px] tabular-nums text-ink-3">
                  {output.width}×{output.height}
                </span>
                <button
                  type="button"
                  className="nodrag rounded px-1 text-[10px] text-ink-3 underline-offset-2 hover:text-accent hover:underline"
                  onClick={() => void media.browse()}
                >
                  {t('video.dropOrPick')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- prompt and controls ------------------------------------- */}
        <div
          className={`flex min-h-0 flex-col space-y-1.5 px-2 pb-2 pt-2 ${
            promptExpanded ? 'flex-1' : 'shrink-0'
          }`}
        >
          <PromptField
            value={data.prompt ?? ''}
            references={references}
            expanded={promptExpanded}
            onToggleExpanded={togglePrompt}
            onChange={(prompt) =>
              updateNodeData(
                props.id,
                { prompt },
                { coalesceKey: `vprompt:${props.id}`, label: 'Edit prompt' },
              )
            }
          />

          {references.length > 0 ? <ReferenceStrip references={references} /> : null}

          {job ? (
            <JobStrip
              job={job}
              online={online}
              percent={percent}
              onCancel={() => job.promptId && void cancelGeneration(job.promptId)}
              onClear={() => clearGeneration(props.id)}
            />
          ) : null}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-action="video-params"
              aria-expanded={paramsOpen}
              className={`nodrag flex h-7 items-center gap-1 rounded border px-1.5 text-[10px] tabular-nums transition-colors ${
                paramsOpen
                  ? 'border-kind-video/60 bg-kind-video/15 text-kind-video'
                  : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1'
              }`}
              onClick={() => setParamsOpen((open) => !open)}
              title={t('video.params')}
            >
              <SlidersHorizontal size={11} />
              {ratioLabel(params.aspectRatio)}
              <span className="text-ink-3">·</span>
              {params.duration}s
              <ChevronDown
                size={10}
                className={`transition-transform ${paramsOpen ? 'rotate-180' : ''}`}
              />
            </button>

            <button
              type="button"
              data-action="video-generate"
              className="nodrag flex h-7 flex-1 items-center justify-center gap-1.5 rounded
                bg-kind-video/15 text-[11px] font-medium text-kind-video
                transition-colors hover:bg-kind-video/25 disabled:opacity-50"
              onClick={() => void generate()}
              disabled={busy || submitting}
            >
              {busy || submitting ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Wand2 size={12} />
              )}
              {/* While a render is in flight the button carries the number too:
                  it is where the eye already is, having just been clicked. */}
              {busy
                ? percent !== null
                  ? t('video.runningPercent', { percent })
                  : t('video.running')
                : t('video.generate')}
            </button>
          </div>
        </div>
      </div>
    </NodeShell>
  )
}

/**
 * The `@` query the caret is inside, if any.
 *
 * Only the character immediately before the `@` is consulted, and it is not
 * consulted at all: the query opens after a space, after a comma, and directly
 * after a Chinese character. Requiring whitespace made `一只猫@` — the way people
 * actually type in Chinese, where a space costs a mode switch — silently do
 * nothing.
 */
function mentionAtCaret(before: string): { start: number; query: string } | null {
  const at = before.lastIndexOf('@')
  if (at < 0) return null

  const query = before.slice(at + 1)
  // A second `@`, a space or a newline ends the query: one token is being typed.
  if (/[\s@]/.test(query)) return null

  return { start: at, query }
}

/**
 * Prompt box with `@` completion and a height that follows its content.
 *
 * A fixed two-line box forces a scrollbar on the very prompts these models
 * reward — a shot, a camera move, a sound clause, then references. Growing up to
 * a cap keeps a long prompt readable without letting one node swallow the
 * canvas; the expand control raises that cap and grows the node with it, for the
 * times a prompt is a paragraph and not a line.
 */
function PromptField({
  value,
  references,
  expanded,
  onToggleExpanded,
  onChange,
}: {
  value: string
  references: NodeReference[]
  expanded: boolean
  onToggleExpanded: () => void
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const area = useRef<HTMLTextAreaElement | null>(null)
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null)
  const [active, setActive] = useState(0)
  const [anchor, setAnchor] = useState<MentionAnchor | null>(null)

  // Collapsed the box follows its content up to 168px (about nine lines) and
  // then scrolls. Expanded it stops measuring: the wrapper is `flex-1`, so the
  // box simply fills whatever the node gives it, which is the only way the extra
  // height ends up here instead of in the preview stage.
  useEffect(() => {
    const element = area.current
    if (!element) return

    if (expanded) {
      element.style.height = ''
      return
    }

    element.style.height = '0px'
    element.style.height = `${Math.min(168, Math.max(46, element.scrollHeight))}px`
  }, [value, expanded])

  /**
   * Places the suggestion list in viewport coordinates.
   *
   * The list is rendered through a portal, so it is not clipped by the node's
   * `overflow-hidden` box and not scaled by the canvas transform. That clipping
   * was the whole bug: the prompt sits at the bottom of a video node, so a list
   * anchored under it fell outside the node and its lower half simply vanished —
   * and expanding the prompt pushed it further out of reach instead of giving it
   * more room.
   *
   * Placement flips above the field when there is no usable space below, and the
   * height is capped to whatever room exists so the list can always be scrolled
   * to its end rather than being cut off.
   */
  useEffect(() => {
    if (!mention) {
      setAnchor(null)
      return
    }

    const measure = () => {
      const element = area.current
      if (!element) return
      const rect = element.getBoundingClientRect()
      const width = Math.min(Math.max(rect.width, 236), window.innerWidth - 16)
      const left = Math.min(Math.max(rect.left, 8), window.innerWidth - width - 8)
      const below = window.innerHeight - rect.bottom - GAP - 8
      const above = rect.top - GAP - 8
      // Below the field by default — that is where the eye already is — unless
      // there is not enough room for even a couple of rows.
      const placement: 'below' | 'above' = below >= MIN_LIST_ROOM || below >= above ? 'below' : 'above'
      const space = placement === 'below' ? below : above

      setAnchor({
        left,
        width,
        placement,
        maxHeight: Math.max(MIN_LIST_ROOM, Math.min(MAX_LIST_HEIGHT, space)),
        top: placement === 'below' ? rect.bottom + GAP : undefined,
        bottom: placement === 'above' ? window.innerHeight - rect.top + GAP : undefined,
      })
    }

    measure()
    window.addEventListener('resize', measure)
    // Capture phase: the canvas scrolls its own pane, and a bubbling listener
    // would never hear about it. `wheel` is there for zooming: the list is
    // positioned in viewport coordinates, so a zoom that is not followed by a
    // re-measure leaves it floating away from the field it belongs to.
    window.addEventListener('scroll', measure, true)
    window.addEventListener('wheel', measure, true)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('wheel', measure, true)
    }
  }, [mention])

  const matches = useMemo(() => {
    if (!mention) return []
    const query = mention.query.toLowerCase()
    if (!query) return references
    return references.filter(
      (ref) => ref.token.toLowerCase().includes(query) || ref.label.toLowerCase().includes(query),
    )
  }, [mention, references])

  const insert = (ref: NodeReference) => {
    const start = mention?.start ?? value.length
    const element = area.current
    const caret = element?.selectionStart ?? value.length
    const next = `${value.slice(0, start)}${ref.token} ${value.slice(Math.max(caret, start))}`
    onChange(next)
    setMention(null)

    const position = start + ref.token.length + 1
    requestAnimationFrame(() => {
      element?.focus()
      element?.setSelectionRange(position, position)
    })
  }

  const handleChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = event.target.value
    onChange(next)

    const caret = event.target.selectionStart ?? next.length
    setActive(0)
    setMention(mentionAtCaret(next.slice(0, caret)))
  }

  return (
    <div className={`relative min-h-0 ${expanded ? 'flex flex-1 flex-col' : ''}`}>
      <div className="mb-1 flex shrink-0 items-center justify-between">
        <span className="text-[9px] uppercase tracking-wider text-ink-3">
          {t('video.promptLabel')}
        </span>
        <button
          type="button"
          data-action="video-prompt-expand"
          aria-expanded={expanded}
          className="nodrag flex h-4 items-center gap-0.5 rounded px-1 text-[9px] text-ink-3
            transition-colors hover:bg-surface-2 hover:text-ink-1"
          onClick={onToggleExpanded}
          title={expanded ? t('video.promptCollapse') : t('video.promptExpand')}
        >
          {expanded ? <ChevronsUpDown size={10} /> : <Maximize2 size={10} />}
          {expanded ? t('video.promptCollapse') : t('video.promptExpand')}
        </button>
      </div>
      <textarea
        ref={area}
        data-video-prompt
        rows={2}
        className={`nodrag nowheel w-full resize-none rounded border border-line
          bg-surface-2/40 px-2 py-1 text-[11px] leading-snug text-ink-1 outline-none
          placeholder:text-ink-3 focus:border-kind-video/70 ${
            expanded ? 'h-full min-h-0 flex-1' : ''
          }`}
        value={value}
        placeholder={
          references.length > 0 ? t('video.promptWithRefs') : t('video.promptPlaceholder')
        }
        spellCheck={false}
        onChange={handleChange}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (!mention) return
          if (event.key === 'Escape') {
            event.preventDefault()
            setMention(null)
            return
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (matches.length === 0) return
            const delta = event.key === 'ArrowDown' ? 1 : -1
            setActive((current) => (current + delta + matches.length) % matches.length)
            return
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            const target = matches[active]
            if (!target) return
            event.preventDefault()
            insert(target)
          }
        }}
      />

      {mention && matches.length > 0 && anchor
        ? createPortal(
            <ul
              data-mention-list
              data-mention-placement={anchor.placement}
              className="fixed z-[80] grid gap-0.5 overflow-y-auto overscroll-contain rounded
                border border-line bg-surface-1 p-1 shadow-float"
              style={{
                left: anchor.left,
                width: anchor.width,
                top: anchor.top,
                bottom: anchor.bottom,
                maxHeight: anchor.maxHeight,
                // Several chips per row. A single column of full-width rows made
                // a four-item list taller than the space it had, which is what
                // turned a short menu into a scroll box.
                gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))',
                alignContent: 'start',
              }}
            >
              {matches.map((ref, index) => (
                <li key={`${ref.nodeId}-${ref.token}`} className="min-w-0">
                  <button
                    type="button"
                    data-mention={`${ref.kind}${ref.index}`}
                    title={`${ref.token} · ${ref.title}`}
                    className={`flex w-full min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left
                      transition-colors ${index === active ? 'bg-kind-video/15' : 'hover:bg-surface-2'}`}
                    // Pointer down, not click: blurring the textarea first would
                    // close the list before the click ever lands.
                    onPointerDown={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      insert(ref)
                    }}
                  >
                    <RefThumb reference={ref} size={18} />
                    <span className="min-w-0 flex-1 truncate text-[10.5px] text-ink-1">
                      {ref.token}
                    </span>
                  </button>
                </li>
              ))}
            </ul>,
            document.body,
          )
        : null}
    </div>
  )
}

/** Space between the prompt field and its suggestion list. */
const GAP = 4

/** Enough of the list to show two rows; below this it flips above the field. */
const MIN_LIST_ROOM = 96

/** Past this the list scrolls: a reference menu is not a document. */
const MAX_LIST_HEIGHT = 248

interface MentionAnchor {
  left: number
  width: number
  placement: 'below' | 'above'
  maxHeight: number
  top?: number
  bottom?: number
}

function ReferenceStrip({ references }: { references: NodeReference[] }) {
  return (
    <div
      data-ref-strip
      className="flex items-center gap-1 overflow-x-auto pb-0.5"
      title={references.map((ref) => ref.token).join(' ')}
    >
      {references.map((ref) => (
        <span
          key={`${ref.nodeId}-${ref.token}`}
          data-ref-chip={`${ref.kind}${ref.index}`}
          title={ref.title}
          className="flex shrink-0 items-center gap-1 rounded border border-line px-1 py-0.5"
        >
          <RefThumb reference={ref} size={18} />
          <span className="text-[9.5px] tabular-nums text-ink-2">{ref.label}</span>
        </span>
      ))}
    </div>
  )
}

function RefThumb({ reference, size }: { reference: NodeReference; size: number }) {
  const color =
    reference.kind === 'image' ? '#5B9DF9' : reference.kind === 'video' ? '#F2A65A' : '#A78BFA'

  if (reference.kind === 'image' && reference.previewUrl) {
    return (
      <img
        src={reference.previewUrl}
        alt=""
        className="shrink-0 rounded-sm object-cover"
        style={{ width: size, height: size }}
        draggable={false}
      />
    )
  }

  const Icon = reference.kind === 'video' ? Film : reference.kind === 'audio' ? Music : ImageIcon

  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-sm"
      style={{ width: size, height: size, background: `${color}26`, color }}
    >
      <Icon size={Math.round(size * 0.55)} />
    </span>
  )
}

/**
 * The parameter panel.
 *
 * Floats beside the node rather than inside it, so the controls get room and the
 * preview keeps its own. Opens to the right normally and to the left when the
 * node sits in the right-hand third of the window, which is the case that would
 * otherwise push half the panel off-screen.
 */
function ParamsPanel({
  params,
  onChange,
  onClose,
}: {
  params: VideoGenerationParams
  onChange: (patch: Partial<VideoGenerationParams>) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const root = useRef<HTMLDivElement | null>(null)
  const [side, setSide] = useState<'left' | 'right'>('right')
  const output = resolveOutputSize(params.aspectRatio, params.megapixels)
  const extended = isExtendedDuration(params.duration)

  useEffect(() => {
    const anchor = root.current?.parentElement?.getBoundingClientRect()
    if (anchor) setSide(anchor.left > window.innerWidth * 0.62 ? 'left' : 'right')
  }, [])

  return (
    <div
      ref={root}
      data-video-params-panel
      className="nodrag nowheel absolute z-40 w-[268px] overflow-hidden rounded-lg border
        border-line bg-surface-1 shadow-float"
      style={{ top: 34, [side]: 'calc(100% + 10px)' }}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <header className="flex h-8 items-center gap-1.5 border-b border-line px-2.5">
        <SlidersHorizontal size={11} className="text-kind-video" />
        <span className="flex-1 text-[11px] font-medium text-ink-1">{t('video.params')}</span>
        <button
          type="button"
          className="flex h-5 w-5 items-center justify-center rounded text-ink-3 hover:bg-surface-2 hover:text-ink-1"
          onClick={onClose}
          aria-label={t('action.close')}
        >
          <ChevronDown size={12} className="rotate-180" />
        </button>
      </header>

      <div className="max-h-[440px] overflow-y-auto px-2.5 py-2">
        {/* ratio: landscape and portrait, the workflow's own eight */}
        <p className="mb-1 text-[9px] uppercase tracking-wider text-ink-3">{t('video.ratio')}</p>
        <p className="mb-1 text-[9.5px] text-ink-3">{t('video.landscape')}</p>
        <div className="mb-1 grid grid-cols-4 gap-1">
          {LANDSCAPE_RATIOS.map((ratio) => (
            <RatioChip
              key={ratio}
              ratio={ratio}
              active={params.aspectRatio === ratio}
              onClick={() => onChange({ aspectRatio: ratio })}
            />
          ))}
        </div>
        <p className="mb-1 text-[9.5px] text-ink-3">{t('video.portrait')}</p>
        <div className="mb-2 grid grid-cols-4 gap-1">
          {PORTRAIT_RATIOS.map((ratio) => (
            <RatioChip
              key={ratio}
              ratio={ratio}
              active={params.aspectRatio === ratio}
              onClick={() => onChange({ aspectRatio: ratio })}
            />
          ))}
        </div>

        {/* resolution: megapixels, the workflow's real control */}
        <p className="mb-1 text-[9px] uppercase tracking-wider text-ink-3">
          {t('video.resolution')}
        </p>
        <div className="mb-2 grid grid-cols-4 gap-1">
          {RESOLUTION_PRESETS.map((preset) => (
            <button
              key={preset.megapixels}
              type="button"
              data-resolution={preset.label}
              aria-pressed={params.megapixels === preset.megapixels}
              className={`flex h-9 flex-col items-center justify-center rounded border text-[9.5px] tabular-nums transition-colors ${
                params.megapixels === preset.megapixels
                  ? 'border-kind-video/60 bg-kind-video/15 text-kind-video'
                  : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1'
              }`}
              onClick={() => onChange({ megapixels: preset.megapixels })}
            >
              <span className="font-medium">{preset.label}</span>
              <span className="text-[8.5px] opacity-70">{preset.megapixels}MP</span>
            </button>
          ))}
        </div>

        {/* duration */}
        <div className="mb-1 flex items-baseline justify-between">
          <span className="text-[9px] uppercase tracking-wider text-ink-3">
            {t('video.duration')}
          </span>
          <span
            data-duration-value
            className={`text-[10.5px] tabular-nums ${extended ? 'text-kind-danger' : 'text-ink-2'}`}
          >
            {params.duration}s · {durationToFrames(params.duration)}f
          </span>
        </div>
        <div className="mb-1 flex flex-wrap gap-1">
          {DURATION_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              data-duration={preset}
              aria-pressed={params.duration === preset}
              className={`h-5 rounded border px-1.5 text-[9.5px] tabular-nums transition-colors ${
                params.duration === preset
                  ? 'border-kind-video/60 bg-kind-video/15 text-kind-video'
                  : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1'
              }`}
              onClick={() => onChange({ duration: preset })}
            >
              {preset}s
            </button>
          ))}
        </div>
        <input
          data-duration-slider
          type="range"
          className="h-1 w-full cursor-pointer accent-[#F2A65A]"
          min={MIN_DURATION}
          max={MAX_DURATION}
          step={1}
          value={params.duration}
          onChange={(event) => onChange({ duration: Number(event.target.value) })}
          aria-label={t('video.freeDuration')}
        />
        {extended ? (
          <p className="mt-1 text-[9px] leading-tight text-kind-danger">
            {t('video.extendedWarning')}
          </p>
        ) : null}

        {/* steps */}
        <div className="mt-2 flex items-center gap-2">
          <span className="flex-1 text-[9px] uppercase tracking-wider text-ink-3">
            {t('video.steps')}
          </span>
          <input
            data-steps-input
            type="number"
            min={STEP_RANGE.min}
            max={STEP_RANGE.max}
            step={1}
            value={params.steps}
            onChange={(event) => onChange({ steps: Number(event.target.value) })}
            className="h-5 w-14 rounded border border-line bg-surface-2/40 px-1 text-right
              text-[10.5px] tabular-nums text-ink-1 outline-none focus:border-kind-video/70"
            aria-label={t('video.steps')}
          />
          <span className="text-[9.5px] text-ink-3">
            {params.steps === STEPS_DEFAULT ? t('video.default') : t('video.custom')}
          </span>
        </div>

        {/* seed */}
        <div className="mt-1.5 flex items-center gap-1.5">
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
              text-[10.5px] tabular-nums text-ink-1 outline-none focus:border-kind-video/70"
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

        <div className="mt-2 rounded border border-line bg-surface-2/50 px-1.5 py-1 text-[9.5px] tabular-nums text-ink-3">
          {ratioName(params.aspectRatio)} · {output.width}×{output.height} · {durationToFrames(params.duration)}f
          @24fps
        </div>
      </div>
    </div>
  )
}

function RatioChip({
  ratio,
  active,
  onClick,
}: {
  ratio: AspectRatio
  active: boolean
  onClick: () => void
}) {
  // `ratio` is the full label — "16:9 (Widescreen)" — so the numbers have to be
  // parsed out of it, not split on the colon.
  const [w, h] = ratioParts(ratio)
  const wide = w >= h
  return (
    <button
      type="button"
      data-ratio={ratioLabel(ratio)}
      aria-pressed={active}
      title={ratio}
      className={`flex h-9 flex-col items-center justify-center gap-0.5 rounded border text-[9.5px] tabular-nums transition-colors ${
        active
          ? 'border-kind-video/60 bg-kind-video/15 text-kind-video'
          : 'border-line text-ink-2 hover:bg-surface-2 hover:text-ink-1'
      }`}
      onClick={onClick}
    >
      {/* A shape says the ratio faster than the numbers do. */}
      <span
        className="block rounded-[1px] border border-current opacity-70"
        style={{
          width: wide ? 15 : Math.max(5, (15 * w) / h),
          height: wide ? Math.max(5, (15 * h) / w) : 15,
        }}
      />
      {ratioLabel(ratio)}
    </button>
  )
}

function JobStrip({
  job,
  online,
  percent,
  onCancel,
  onClear,
}: {
  job: NonNullable<VideoNodeData['job']>
  online: boolean
  /** 0–100 while running, null otherwise. */
  percent: number | null
  onCancel: () => void
  onClear: () => void
}) {
  const { t } = useI18n()

  const tone =
    job.status === 'failed'
      ? 'text-kind-danger'
      : job.status === 'done'
        ? 'text-kind-image'
        : 'text-kind-video'

  const label =
    job.status === 'queued' && !online
      ? t('video.offline')
      : job.status === 'failed'
        ? (job.message ?? t('video.job.failed'))
        : t(`video.job.${job.status}`)

  return (
    <div
      data-job-strip
      data-job-status={job.status}
      className="flex items-center gap-1.5 rounded bg-surface-2/60 px-1.5 py-1"
    >
      {job.status === 'running' || job.status === 'queued' ? (
        <Loader2 size={11} className={`shrink-0 animate-spin ${tone}`} />
      ) : job.status === 'done' ? (
        <Play size={11} className={`shrink-0 ${tone}`} />
      ) : (
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full bg-current ${tone}`} />
      )}
      <span className={`nowrap-ellipsis flex-1 text-[9.5px] ${tone}`}>{label}</span>
      {percent !== null ? (
        <span
          data-job-percent
          className="shrink-0 font-mono text-[10px] tabular-nums text-kind-video"
        >
          {percent}%
        </span>
      ) : null}
      {job.status === 'queued' || job.status === 'running' ? (
        <button
          type="button"
          className="nodrag shrink-0 rounded px-1 text-[9px] text-ink-3 transition-colors hover:text-kind-danger"
          onClick={onCancel}
        >
          {t('action.cancel')}
        </button>
      ) : (
        <button
          type="button"
          className="nodrag shrink-0 rounded p-0.5 text-ink-3 transition-colors hover:text-kind-danger"
          onClick={onClear}
          title={t('video.clearJob')}
          aria-label={t('video.clearJob')}
        >
          <Trash2 size={10} />
        </button>
      )}
    </div>
  )
}
