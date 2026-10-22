/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Bottom status bar.
 *
 * A quiet readout of what is on the canvas, plus the zoom presets. The presets
 * matter more than they look: at 50% you check composition, at 100% you check
 * text fit, at 200% you check a port or a handle.
 */

import { AlertTriangle, Circle } from 'lucide-react'
import { useMemo, useState } from 'react'

import { findOrphans } from '@scenvo/core'

import { useCanvasStore } from '@/store/canvasStore'
import { useProjectStore } from '@/store/projectStore'
import { useI18n, useUiStore } from '@/store/uiStore'

const ZOOM_PRESETS = [0.5, 1, 2]

export function StatusBar() {
  const { t } = useI18n()
  const doc = useCanvasStore((s) => s.doc)
  const selection = useCanvasStore((s) => s.selection)
  const setSelection = useCanvasStore((s) => s.setSelection)
  const saving = useProjectStore((s) => s.saving)
  const lastSavedAt = useCanvasStore((s) => s.lastSavedAt)
  const flowApi = useUiStore((s) => s.flowApi)
  const readOnly = useUiStore((s) => s.readOnly)
  const snapEnabled = useUiStore((s) => s.snapEnabled)
  const [presetsOpen, setPresetsOpen] = useState(false)

  const orphans = useMemo(() => findOrphans(doc), [doc])

  // The viewport lives in the document, so zoom is read straight from it.
  const zoom = Math.round(doc.viewport.zoom * 100)

  return (
    <footer className="flex h-6 shrink-0 items-center gap-2.5 border-t border-line bg-surface-1 px-3 text-2xs text-ink-3">
      <span className="tabular-nums">{t('status.nodesTotal', { count: doc.nodes.length })}</span>
      <span className="text-line-strong/60">·</span>
      <span className="tabular-nums">{t('status.edgesTotal', { count: doc.edges.length })}</span>

      {selection.length > 0 ? (
        <>
          <span className="text-line-strong/60">·</span>
          <span className="text-ink-2 tabular-nums">
            {t('status.selected', { count: selection.length })}
          </span>
        </>
      ) : null}

      {/* Orphans are the nodes that vanish into a large canvas: nothing links to
          them, so no edge leads the eye there. Clicking selects them all. */}
      {orphans.length > 0 ? (
        <>
          <span className="text-line-strong/60">·</span>
          <button
            type="button"
            data-status="orphans"
            className="flex items-center gap-1 rounded px-1 text-kind-video/90
              transition-colors hover:bg-kind-video/12 hover:text-kind-video"
            onClick={() => setSelection(orphans.map((n) => n.id))}
            title={t('outline.orphanHint')}
          >
            <AlertTriangle size={9} />
            <span className="tabular-nums">{t('status.orphans', { count: orphans.length })}</span>
          </button>
        </>
      ) : null}

      {readOnly ? (
        <>
          <span className="text-line-strong/60">·</span>
          <span className="rounded bg-accent/15 px-1 text-accent">{t('status.readOnly')}</span>
        </>
      ) : null}

      <div className="flex-1" />

      <span className="hidden items-center gap-1 sm:flex">
        <Circle size={5} className="fill-current" />
        {saving ? t('app.saving') : lastSavedAt ? t('app.localOnly') : t('app.unsaved')}
      </span>

      {!snapEnabled ? (
        <>
          <span className="text-line-strong/60">·</span>
          <span>{t('status.snapOff')}</span>
        </>
      ) : null}

      <span className="text-line-strong/60">·</span>

      <button
        type="button"
        className="rounded px-1 transition-colors hover:bg-surface-2 hover:text-ink-1"
        onClick={() => flowApi?.zoomOut()}
        title={t('action.zoomOut')}
        aria-label={t('action.zoomOut')}
      >
        −
      </button>

      <div className="relative">
        <button
          type="button"
          data-status="zoom"
          className="w-11 rounded px-1 text-center tabular-nums transition-colors
            hover:bg-surface-2 hover:text-ink-1"
          onClick={() => setPresetsOpen((open) => !open)}
          title={t('action.zoomIn')}
        >
          {t('status.zoom', { percent: zoom })}
        </button>

        {presetsOpen ? (
          <div
            className="absolute bottom-full left-1/2 z-30 mb-1 -translate-x-1/2 overflow-hidden
              rounded-md border border-line bg-surface-1 py-0.5 shadow-panel"
            role="menu"
          >
            {ZOOM_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                data-zoom-preset={preset}
                className="block w-full whitespace-nowrap px-3 py-1 text-left text-2xs text-ink-2
                  transition-colors hover:bg-surface-2 hover:text-ink-1"
                onClick={() => {
                  setPresetsOpen(false)
                  flowApi?.zoomTo(preset)
                }}
              >
                {Math.round(preset * 100)}%
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <button
        type="button"
        className="rounded px-1 transition-colors hover:bg-surface-2 hover:text-ink-1"
        onClick={() => flowApi?.zoomIn()}
        title={t('action.zoomIn')}
        aria-label={t('action.zoomIn')}
      >
        +
      </button>
      <button
        type="button"
        data-status="fit"
        className="rounded px-1 transition-colors hover:bg-surface-2 hover:text-ink-1"
        onClick={() => flowApi?.fitView({ padding: 0.18, duration: 240 })}
        title={t('action.fitView')}
        aria-label={t('action.fitView')}
      >
        ⤢
      </button>
    </footer>
  )
}
