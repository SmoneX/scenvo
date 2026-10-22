/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Floating arrange bar.
 *
 * Appears only when two or more nodes are selected — the exact condition under
 * which alignment is meaningful — and sits above the canvas so it never covers
 * the inspector.
 */

import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
} from 'lucide-react'

import { useCanvasStore, type AlignMode } from '@/store/canvasStore'
import { useI18n } from '@/store/uiStore'

interface Action {
  mode: AlignMode | 'distributeH' | 'distributeV'
  labelKey: Parameters<ReturnType<typeof useI18n>['t']>[0]
  icon: typeof AlignStartVertical
  needs: number
}

const ACTIONS: Action[] = [
  { mode: 'left', labelKey: 'action.alignLeft', icon: AlignStartVertical, needs: 2 },
  { mode: 'centerX', labelKey: 'action.alignCenterX', icon: AlignCenterVertical, needs: 2 },
  { mode: 'right', labelKey: 'action.alignRight', icon: AlignEndVertical, needs: 2 },
  { mode: 'top', labelKey: 'action.alignTop', icon: AlignStartHorizontal, needs: 2 },
  { mode: 'centerY', labelKey: 'action.alignCenterY', icon: AlignCenterHorizontal, needs: 2 },
  { mode: 'bottom', labelKey: 'action.alignBottom', icon: AlignEndHorizontal, needs: 2 },
  { mode: 'distributeH', labelKey: 'action.distributeH', icon: AlignHorizontalSpaceAround, needs: 3 },
  { mode: 'distributeV', labelKey: 'action.distributeV', icon: AlignVerticalSpaceAround, needs: 3 },
]

export function ArrangeBar() {
  const { t } = useI18n()
  const selection = useCanvasStore((s) => s.selection)
  const alignNodes = useCanvasStore((s) => s.alignNodes)
  const distributeNodes = useCanvasStore((s) => s.distributeNodes)

  if (selection.length < 2) return null

  return (
    <div
      className="pointer-events-auto absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center
        gap-0.5 rounded-lg border border-line bg-surface-1/95 px-1 py-1 shadow-panel backdrop-blur"
      role="toolbar"
      aria-label={t('toolbar.align')}
    >
      {ACTIONS.map(({ mode, labelKey, icon: Icon, needs }, index) => {
        const disabled = selection.length < needs
        const isDistribute = mode === 'distributeH' || mode === 'distributeV'

        return (
          <div key={mode} className="flex items-center">
            {index === 6 ? <span className="mx-1 h-4 w-px bg-line" aria-hidden /> : null}
            <button
              type="button"
              className="flex h-6 w-6 items-center justify-center rounded text-ink-2
                transition-colors hover:bg-surface-2 hover:text-ink-1 disabled:opacity-30
                disabled:hover:bg-transparent"
              disabled={disabled}
              title={disabled ? t('toolbar.requiresMulti') : t(labelKey)}
              aria-label={t(labelKey)}
              onClick={() => {
                if (isDistribute) {
                  distributeNodes(selection, mode === 'distributeH' ? 'horizontal' : 'vertical')
                } else {
                  alignNodes(selection, mode)
                }
              }}
            >
              <Icon size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
