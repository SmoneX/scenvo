/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared chrome for every node type.
 *
 * Centralising the frame means port positions, resize handles, selection rings,
 * collapse behaviour, the type stripe and the metadata footer are defined once.
 * Individual node components only render their content.
 */

import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/react'
import { ChevronDown, ChevronRight, Lock } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import {
  NODE_SPECS,
  type ImageNodeData,
  type NodeType,
  type ScenvoNode,
  type ScriptNodeData,
} from '@scenvo/core'

import { useCanvasStore } from '@/store/canvasStore'
import { useI18n, useUiStore } from '@/store/uiStore'

/**
 * Connection port diameter, in CSS pixels.
 *
 * The ring is 20px and floats 8px outside the node border — a shape you can
 * aim at, rather than a dot that happens to be on the edge. Its invisible grab
 * ring (`.react-flow__handle::after` in index.css) widens the target further.
 * Change the CSS as well as this value.
 */
const PORT_SIZE = 20

/** Accent colour per node kind. Kept in one place so edges can match nodes. */
export const KIND_COLOR: Record<NodeType, string> = {
  text: '#8B96A8',
  image: '#5B9DF9',
  video: '#F2A65A',
  audio: '#A78BFA',
  script: '#4ECBB0',
  group: '#7C8598',
}

/** Display names, kept short so they fit the header at small zoom levels. */
export const KIND_LABEL: Record<NodeType, string> = {
  text: 'Text',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  script: 'Script',
  group: 'Group',
}

export interface NodeShellProps {
  rfProps: NodeProps
  nodeType: NodeType
  title: string
  icon: ReactNode
  children: ReactNode
  headerRight?: ReactNode
  contentClassName?: string
  /** Hide the content padding, e.g. for media that should bleed to the edge. */
  flush?: boolean
  /** Enables the React Flow resize handles when the node is selected. */
  resizable?: boolean
  /** Footer line shown under the content, e.g. dimensions or shot count. */
  meta?: string
  /**
   * Rendered outside the clipped content box, so a popover can extend past the
   * node's own bounds. The crop dialog needs the same trick via a portal, but a
   * parameter panel has to move with the node, so it stays in the tree.
   */
  overlay?: ReactNode
  /** Draws attention to the node while it is generating. */
  busy?: boolean
  /** 0..1, shown as a thin bar along the top edge. */
  progress?: number
  /**
   * Called when a file is dropped anywhere on the node.
   *
   * The whole node is the drop target, not just the empty-state box. A node that
   * already holds a picture used to have no `onDrop` at all — the empty state
   * owned it — so dropping a second file on a filled node did nothing at all,
   * which reads as "this node cannot load files".
   */
  onFileDrop?: (file: File) => void
}

export function NodeShell({
  rfProps,
  nodeType,
  title,
  icon,
  children,
  headerRight,
  contentClassName,
  flush = false,
  resizable = true,
  meta,
  overlay,
  busy = false,
  progress,
  onFileDrop,
}: NodeShellProps) {
  const storeNode = useCanvasStore((s) => s.doc.nodes.find((n) => n.id === rfProps.id))
  const toggleCollapse = useCanvasStore((s) => s.toggleCollapse)
  const toggleLock = useCanvasStore((s) => s.toggleLock)
  const resizeNode = useCanvasStore((s) => s.resizeNode)
  const setNodeTitle = useCanvasStore((s) => s.setNodeTitle)
  const theme = useUiStore((s) => s.theme)
  const readOnly = useUiStore((s) => s.readOnly)
  const { t } = useI18n()

  const spec = NODE_SPECS[nodeType]
  const accent = KIND_COLOR[nodeType]
  const collapsed = storeNode?.collapsed ?? false
  const locked = storeNode?.locked ?? false
  const selected = Boolean(rfProps.selected)

  const [editingTitle, setEditingTitle] = useState(false)
  const [draftTitle, setDraftTitle] = useState(title)
  const titleRef = useRef<HTMLInputElement | null>(null)

  /**
   * Depth counter for the drag overlay.
   *
   * `dragleave` fires when the pointer crosses into a child element, so a
   * boolean flips off and on as the cursor moves over the node's own text and
   * images. Counting enter/leave pairs is the reliable way to know when the drag
   * has actually left.
   */
  const [dragDepth, setDragDepth] = useState(0)
  const dropEnabled = Boolean(onFileDrop) && !readOnly && !locked
  const acceptFile = onFileDrop

  useEffect(() => {
    if (!editingTitle) setDraftTitle(title)
  }, [title, editingTitle])

  useEffect(() => {
    if (editingTitle) {
      titleRef.current?.focus()
      titleRef.current?.select()
    }
  }, [editingTitle])

  const commitTitle = () => {
    setEditingTitle(false)
    if (draftTitle.trim() !== title) setNodeTitle(rfProps.id, draftTitle)
  }

  const isDark = theme === 'dark'
  const surface = isDark ? '#1C1F26' : '#FFFFFF'
  const border = selected ? accent : isDark ? '#2C3039' : '#DCE0E8'
  const headerText = isDark ? '#C9CFDA' : '#3A4150'
  const bodyText = isDark ? '#8E96A5' : '#606877'

  const empty = isEmpty(nodeType, storeNode)

  /**
   * Ports are drawn entirely from one custom property.
   *
   * The bead, its rim and the hover halo all read `--port-color`, so a node
   * only has to say which accent it uses and the port styling stays in CSS
   * where the animations live.
   *
   * Vertical placement is a percentage plus a fixed offset, with half the ring
   * pulled back by `marginTop`. `translateY(-50%)` would be the obvious way to
   * centre it, but `transform` is already carrying the hover scale — mixing the
   * two means the ring jumps to a different anchor the moment you point at it.
   */
  const portStyle = (offset: number): CSSProperties =>
    ({
      top: `calc(50% + ${offset}px)`,
      marginTop: -PORT_SIZE / 2,
      '--port-color': accent,
    }) as CSSProperties

  return (
    <>
      {resizable && !readOnly ? (
        <NodeResizer
          isVisible={selected && !locked}
          minWidth={spec.minSize.width}
          minHeight={spec.minSize.height}
          lineStyle={{ borderWidth: 0 }}
          handleStyle={{
            width: 8,
            height: 8,
            borderRadius: 2,
            background: accent,
            border: '1.5px solid var(--surface-1)',
          }}
          // The document owns node size, so a resize must be written back or it
          // silently reverts the next time the document changes.
          onResizeEnd={(_event, params) => {
            resizeNode(rfProps.id, { width: params.width, height: params.height }, {
              label: 'Resize node',
            })
          }}
        />
      ) : null}

      <div
        className={`scenvo-node relative flex h-full w-full flex-col rounded-node
          ${locked ? 'is-locked' : ''}`}
        style={{
          background: surface,
          border: `1px solid ${dragDepth > 0 ? accent : border}`,
          // A selected node lifts: a ring in its own colour plus a deeper
          // shadow. Without the depth cue, selection at low zoom is easy to miss.
          boxShadow:
            dragDepth > 0
              ? `0 0 0 2px ${accent}, 0 0 22px -4px ${accent}`
              : selected
                ? `0 0 0 1px ${accent}, 0 10px 28px -12px rgba(0,0,0,.6)`
                : '0 1px 2px rgba(0,0,0,.18), 0 8px 24px -14px rgba(0,0,0,.45)',
        }}
        data-node-id={rfProps.id}
        data-node-type={nodeType}
        data-drop-active={dragDepth > 0 ? 'true' : undefined}
        // Files can land anywhere on the node, not only on the empty-state box:
        // dropping one on a node that already has content replaces it, which is
        // what "load a file into this node" means once it is no longer empty.
        onDragOver={
          dropEnabled
            ? (event) => {
                if (!hasFiles(event.dataTransfer)) return
                event.preventDefault()
                event.stopPropagation()
                event.dataTransfer.dropEffect = 'copy'
              }
            : undefined
        }
        onDragEnter={
          dropEnabled
            ? (event) => {
                if (!hasFiles(event.dataTransfer)) return
                event.preventDefault()
                event.stopPropagation()
                setDragDepth((depth) => depth + 1)
              }
            : undefined
        }
        onDragLeave={
          dropEnabled
            ? (event) => {
                if (!hasFiles(event.dataTransfer)) return
                event.stopPropagation()
                setDragDepth((depth) => Math.max(0, depth - 1))
              }
            : undefined
        }
        onDrop={
          dropEnabled
            ? (event) => {
                const file = event.dataTransfer.files[0]
                if (!file) return
                // Stop here so the canvas does not also read the drop and create
                // a second, empty node beside this one.
                event.preventDefault()
                event.stopPropagation()
                setDragDepth(0)
                // Captured locally: `onFileDrop` is optional, and the closure
                // would otherwise have to trust `dropEnabled` to narrow it.
                acceptFile?.(file)
              }
            : undefined
        }
      >
        {/* Only the content is clipped, so the corners stay round. The ports are
            rendered outside this box: clipping a 12px dot that straddles the
            border left roughly a pixel of reachable area, and a connection that
            cannot be grabbed is a connection that cannot be made. */}
        <div className="relative flex h-full w-full flex-col overflow-hidden rounded-[inherit]">
        {/* Type stripe: a 3px bar down the left edge. At small zoom the header
            text is unreadable, but the stripe still says what kind of node this is. */}
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-[3px]"
          style={{ background: accent, opacity: selected ? 1 : 0.72 }}
        />

        {/* Progress rides along the bottom edge of the header. A determinate
            bar beats a spinner here: a clip takes minutes and "how far along"
            is the only question anyone asks. */}
        {busy ? (
          <span
            aria-hidden
            data-node-progress
            className="pointer-events-none absolute left-0 top-[30px] h-[2px] transition-[width] duration-300"
            style={{
              width: `${Math.round((progress ?? 0) * 100)}%`,
              background: accent,
              boxShadow: `0 0 8px ${accent}`,
            }}
          />
        ) : null}

        {/* Drop hint. The border change alone is easy to miss on a dark canvas
            at low zoom, so the node also says what will happen. */}
        {dragDepth > 0 ? (
          <div
            data-drop-hint
            className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center
              rounded-[inherit]"
            style={{ background: `${accent}1A` }}
          >
            <span
              className="rounded px-2 py-1 text-[11px] font-medium"
              style={{ background: accent, color: '#12141A' }}
            >
              {t('node.dropToLoad')}
            </span>
          </div>
        ) : null}

        <div
          className="flex h-[30px] shrink-0 items-center gap-1.5 pl-3 pr-2"
          style={{
            background: isDark ? '#22262E' : '#F5F7FA',
            borderBottom: collapsed ? 'none' : `1px solid ${isDark ? '#2C3039' : '#E7EAF0'}`,
          }}
        >
          <span
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded"
            style={{ color: accent }}
          >
            {icon}
          </span>

          {editingTitle ? (
            <input
              ref={titleRef}
              data-title-input
              className="nodrag min-w-0 flex-1 rounded bg-surface-1 px-1 text-[11.5px]
                font-medium ring-1 ring-inset"
              style={{ color: headerText, outlineColor: accent }}
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  commitTitle()
                }
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setDraftTitle(title)
                  setEditingTitle(false)
                }
                event.stopPropagation()
              }}
              aria-label={t('app.rename')}
            />
          ) : (
            <span
              data-node-title
              className="nowrap-ellipsis flex-1 text-[11.5px] font-medium tracking-tight"
              style={{ color: headerText }}
              title={`${title} — ${t('app.rename')}`}
              onDoubleClick={(event) => {
                if (readOnly || locked) return
                // Renaming and focusing both hang off a double click. Without
                // stopping propagation here, the canvas handler would also fire
                // and zoom into the node the moment you try to rename it.
                event.stopPropagation()
                setEditingTitle(true)
              }}
            >
              {title}
            </span>
          )}

          {!collapsed && empty ? (
            <span
              className="shrink-0 rounded px-1 py-px text-[9.5px] font-medium leading-[14px]"
              style={{ background: `${accent}1F`, color: accent }}
            >
              {t('node.badge.empty')}
            </span>
          ) : null}

          {headerRight ? <div className="flex items-center gap-0.5">{headerRight}</div> : null}

          {locked ? (
            <button
              type="button"
              className="nodrag flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-black/10"
              style={{ color: accent }}
              onClick={() => toggleLock(rfProps.id)}
              title={t('action.unlock')}
              aria-label={t('action.unlock')}
            >
              <Lock size={11} />
            </button>
          ) : null}

          <button
            type="button"
            className="nodrag flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-black/10"
            style={{ color: bodyText }}
            onClick={() => toggleCollapse(rfProps.id)}
            title={collapsed ? t('action.expand') : t('action.collapse')}
            aria-label={collapsed ? t('action.expand') : t('action.collapse')}
          >
            {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>

        {collapsed ? null : (
          <>
            <div
              className={`relative min-h-0 flex-1 ${flush ? '' : 'p-2.5'} ${contentClassName ?? ''}`}
            >
              {children}
            </div>

            {meta ? (
              <div
                className="flex h-[18px] shrink-0 items-center justify-between px-2.5 text-[9.5px]
                  tabular-nums"
                style={{
                  color: isDark ? '#6C737F' : '#8A919C',
                  borderTop: `1px solid ${isDark ? '#252A32' : '#EEF1F5'}`,
                  background: isDark ? '#1A1D23' : '#FAFBFC',
                }}
              >
                <span className="nowrap-ellipsis">{meta}</span>
                <span>{KIND_LABEL[nodeType]}</span>
              </div>
            ) : null}
          </>
        )}

        </div>

        {!readOnly
          ? spec.inputs.map((port, index) => (
              <Handle
                key={`in-${port.id}`}
                id={port.id}
                type="target"
                position={Position.Left}
                className="scenvo-port"
                style={portStyle(portOffset(index, spec.inputs.length))}
                title={`${port.label} · ${port.kind}`}
                data-port-label={port.label}
              >
                {/* A bare dot gives no clue what it accepts. The label only
                    appears on hover so it never competes with the content. */}
                <span
                  className="pointer-events-none absolute right-full mr-2.5 hidden whitespace-nowrap
                    rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                  style={{
                    background: isDark ? '#2A2F38' : '#2C3138',
                    color: '#E8EAED',
                    boxShadow: '0 2px 8px -2px rgba(0,0,0,.5)',
                  }}
                >
                  {port.label}
                </span>
              </Handle>
            ))
          : null}

        {!readOnly
          ? spec.outputs.map((port, index) => (
              <Handle
                key={`out-${port.id}`}
                id={port.id}
                type="source"
                position={Position.Right}
                className="scenvo-port"
                style={portStyle(portOffset(index, spec.outputs.length))}
                title={`${port.label} · ${port.kind}`}
                data-port-label={port.label}
              >
                <span
                  className="pointer-events-none absolute left-full ml-2.5 hidden whitespace-nowrap
                    rounded px-1.5 py-0.5 text-[9.5px] font-medium"
                  style={{
                    background: isDark ? '#2A2F38' : '#2C3138',
                    color: '#E8EAED',
                    boxShadow: '0 2px 8px -2px rgba(0,0,0,.5)',
                  }}
                >
                  {port.label}
                </span>
              </Handle>
            ))
          : null}

        {overlay}
      </div>
    </>
  )
}

/**
 * Whether a node has no content yet.
 *
 * Used for the header badge. Kept here rather than in each node component so the
 * rule is stated once and cannot drift between node types.
 */
/**
 * Whether a drag carries files rather than something else.
 *
 * Dragging a node, an edge, or text selection across a node must not light up its
 * drop target: only a file drag can be loaded. `types` is checked rather than
 * `files.length` because the browser withholds the file list until the drop, but
 * reports the types throughout the drag.
 */
function hasFiles(transfer: DataTransfer | null): boolean {
  if (!transfer) return false
  return Array.from(transfer.types ?? []).includes('Files')
}

function isEmpty(nodeType: NodeType, node: ScenvoNode | undefined): boolean {
  if (!node) return true

  switch (nodeType) {
    case 'text':
      return !(node.data as { text?: string }).text?.trim()
    case 'image':
    case 'video':
    case 'audio':
      return !(node.data as ImageNodeData).previewUrl
    case 'script':
      return ((node.data as ScriptNodeData).shots ?? []).length === 0
    case 'group':
      return false
    default:
      return false
  }
}

/**
 * Ports sit in the vertical middle of the node, and a node with more than one
 * spreads them symmetrically around that middle line.
 *
 * The old rule stacked them from the top, which left a tall node looking like it
 * had been wired at the shoulder. Returns the offset from centre, in pixels, so
 * callers can leave the percentage part to CSS and stay correct when the node is
 * resized or collapsed.
 */
function portOffset(index: number, total: number): number {
  if (total <= 1) return 0
  // 28px keeps the 20px rings clear of each other while staying tight enough to
  // read as one group rather than two unrelated dots.
  const gap = 28
  return (index - (total - 1) / 2) * gap
}

/** Reads the store node a component corresponds to, with the type narrowed. */
export function useStoreNode<T extends NodeType>(
  id: string,
  expected: T,
): ScenvoNode<T> | undefined {
  return useCanvasStore((s) => {
    const node = s.doc.nodes.find((n) => n.id === id)
    if (!node || node.type !== expected) return undefined
    return node as ScenvoNode<T>
  })
}
