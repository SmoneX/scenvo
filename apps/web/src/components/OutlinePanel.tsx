/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Outline panel.
 *
 * A flat list of every node, grouped by kind, with the orphaned ones surfaced
 * separately. On a canvas past a few dozen nodes, finding something by eye means
 * panning around hoping; this is the index.
 *
 * Rows are keyboard navigable and clicking one selects and frames the node.
 */

import {
  AlertTriangle,
  Clapperboard,
  Film,
  Image as ImageIcon,
  Layers,
  Music,
  Search,
  Type,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'

import { findOrphans, type NodeType, type ScenvoNode } from '@scenvo/core'

import { KIND_COLOR } from './nodes/NodeShell'
import { useCanvasStore } from '@/store/canvasStore'
import { useI18n, useUiStore } from '@/store/uiStore'

const ICONS: Record<NodeType, typeof Type> = {
  text: Type,
  image: ImageIcon,
  video: Film,
  audio: Music,
  script: Clapperboard,
  group: Layers,
}

/** Display order: content kinds first, frames last. */
const ORDER: NodeType[] = ['script', 'text', 'image', 'video', 'audio', 'group']

export function OutlinePanel() {
  const { t } = useI18n()
  const open = useUiStore((s) => s.outlineOpen)
  const setOpen = useUiStore((s) => s.setOutlineOpen)
  const doc = useCanvasStore((s) => s.doc)
  const nodes = doc.nodes
  const selection = useCanvasStore((s) => s.selection)
  const setSelection = useCanvasStore((s) => s.setSelection)
  const flowApi = useUiStore((s) => s.flowApi)

  const [filter, setFilter] = useState('')

  const orphans = useMemo(() => findOrphans(doc), [doc])

  const grouped = useMemo(() => {
    const query = filter.trim().toLowerCase()
    const buckets = new Map<NodeType, ScenvoNode[]>()

    for (const node of nodes) {
      if (query) {
        const haystack = `${node.title ?? ''} ${t(`node.${node.type}` as never)}`.toLowerCase()
        if (!haystack.includes(query)) continue
      }
      const bucket = buckets.get(node.type)
      if (bucket) bucket.push(node)
      else buckets.set(node.type, [node])
    }

    return ORDER.filter((type) => buckets.has(type)).map((type) => ({
      type,
      items: buckets.get(type) ?? [],
    }))
  }, [nodes, filter, t])

  const total = grouped.reduce((sum, group) => sum + group.items.length, 0)

  if (!open) return null

  const focus = (node: ScenvoNode) => {
    setSelection([node.id])
    // Frames the node with its neighbours visible rather than zooming in so far
    // that context is lost.
    flowApi?.fitView({ padding: 0.55, duration: 260 })
  }

  return (
    <aside
      className="flex w-[220px] shrink-0 flex-col border-r border-line bg-surface-1"
      aria-label={t('outline.title')}
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2.5">
        <span className="flex-1 text-2xs font-medium uppercase tracking-wider text-ink-3">
          {t('outline.title')}
        </span>
        <span className="text-2xs tabular-nums text-ink-3">{nodes.length}</span>
        <button
          type="button"
          className="flex h-5 w-5 items-center justify-center rounded text-ink-3
            transition-colors hover:bg-surface-2 hover:text-ink-1"
          onClick={() => setOpen(false)}
          aria-label={t('help.close')}
        >
          <X size={11} />
        </button>
      </div>

      {/* Filter --------------------------------------------------------- */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
        <Search size={11} className="shrink-0 text-ink-3" />
        <input
          className="min-w-0 flex-1 bg-transparent text-2xs text-ink-1 placeholder:text-ink-3"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={t('outline.filter')}
          aria-label={t('outline.filter')}
        />
        {filter ? (
          <button
            type="button"
            className="shrink-0 rounded p-0.5 text-ink-3 hover:text-ink-1"
            onClick={() => setFilter('')}
            aria-label={t('help.close')}
          >
            <X size={10} />
          </button>
        ) : null}
      </div>

      {/* Orphans -------------------------------------------------------- */}
      {orphans.length > 0 && !filter ? (
        <div className="shrink-0 border-b border-line px-2 py-1.5">
          <div className="flex items-center gap-1 text-2xs text-ink-2">
            <AlertTriangle size={10} />
            <span>{t('outline.orphans', { count: orphans.length })}</span>
          </div>
          <p className="mt-0.5 text-2xs leading-relaxed text-ink-3">
            {t('outline.orphanHint')}
          </p>
        </div>
      ) : null}

      {/* List ----------------------------------------------------------- */}
      <div className="nowheel min-h-0 flex-1 overflow-y-auto scrollbar-thin py-1">
        {total === 0 ? (
          <p className="px-2.5 py-3 text-2xs text-ink-3">
            {filter ? t('outline.noMatch') : t('outline.empty')}
          </p>
        ) : (
          grouped.map(({ type, items }) => {
            const Icon = ICONS[type]
            return (
              <div key={type} className="mb-1">
                <div className="flex items-center gap-1 px-2.5 py-1">
                  <Icon size={10} style={{ color: KIND_COLOR[type] }} />
                  <span className="text-2xs font-medium text-ink-3">
                    {t(`node.${type}` as never)}
                  </span>
                  <span className="text-2xs text-ink-3/70">{items.length}</span>
                </div>

                {items.map((node) => {
                  const selected = selection.includes(node.id)
                  const orphan = orphans.some((o) => o.id === node.id)
                  return (
                    <button
                      key={node.id}
                      type="button"
                      data-outline-node={node.id}
                      className={`flex w-full items-center gap-1.5 py-1 pl-5 pr-2 text-left
                        transition-colors ${
                          selected
                            ? 'bg-accent/12 text-ink-1'
                            : 'text-ink-2 hover:bg-surface-2 hover:text-ink-1'
                        }`}
                      onClick={() => focus(node)}
                      onDoubleClick={() => {
                        setSelection([node.id])
                        flowApi?.fitView({ padding: 0.08, duration: 300 })
                      }}
                      title={node.title ?? node.id}
                    >
                      <span
                        className="h-1 w-1 shrink-0 rounded-full"
                        style={{
                          background: orphan ? 'rgb(var(--ink-3))' : KIND_COLOR[type],
                        }}
                      />
                      <span className="nowrap-ellipsis flex-1 text-2xs">
                        {node.title ?? t(`node.${type}` as never)}
                      </span>
                    </button>
                  )
                })}
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
}
