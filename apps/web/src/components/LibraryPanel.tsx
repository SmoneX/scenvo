/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Left rail.
 *
 * Four tabs, in the order work happens: build the graph, reuse an asset, watch
 * the queue, check the GPU. Splitting them keeps any one of them readable at
 * 188px wide, which a single scrolling column could not.
 */

import {
  Boxes,
  Clapperboard,
  Cpu,
  Film,
  Image as ImageIcon,
  ListChecks,
  Music,
  Plus,
  Trash2,
  Type,
} from 'lucide-react'
import { useState } from 'react'

import { NODE_SPECS, type NodeType } from '@scenvo/core'

import { KIND_COLOR } from './nodes/NodeShell'
import { AssetsPanel } from './panels/AssetsPanel'
import { HardwarePanel } from './panels/HardwarePanel'
import { TasksPanel } from './panels/TasksPanel'
import { useComfyStore } from '@/providers/comfy/comfyStore'
import { useCanvasStore } from '@/store/canvasStore'
import { useProjectStore } from '@/store/projectStore'
import { useI18n, useUiStore } from '@/store/uiStore'

type Tab = 'nodes' | 'assets' | 'tasks' | 'hardware'

const TABS: { id: Tab; icon: typeof Type; label: Parameters<ReturnType<typeof useI18n>['t']>[0] }[] = [
  { id: 'nodes', icon: Boxes, label: 'tab.nodes' },
  { id: 'assets', icon: ImageIcon, label: 'tab.assets' },
  { id: 'tasks', icon: ListChecks, label: 'tab.tasks' },
  { id: 'hardware', icon: Cpu, label: 'tab.hardware' },
]

const PALETTE: { type: NodeType; icon: typeof Type; label: Parameters<ReturnType<typeof useI18n>['t']>[0] }[] = [
  { type: 'text', icon: Type, label: 'node.text' },
  { type: 'image', icon: ImageIcon, label: 'node.image' },
  { type: 'video', icon: Film, label: 'node.video' },
  { type: 'audio', icon: Music, label: 'node.audio' },
  { type: 'script', icon: Clapperboard, label: 'node.script' },
]

export function LibraryPanel() {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('nodes')
  const online = useComfyStore((s) => s.online)
  const activeTasks = useComfyStore(
    (s) => s.tasks.filter((task) => task.status === 'queued' || task.status === 'running').length,
  )
  const addNode = useCanvasStore((s) => s.addNode)
  const flowApi = useUiStore((s) => s.flowApi)
  const pushToast = useUiStore((s) => s.pushToast)

  const projects = useProjectStore((s) => s.projects)
  const activeId = useCanvasStore((s) => s.doc.meta.id)
  const openProject = useProjectStore((s) => s.openProject)
  const createProject = useProjectStore((s) => s.createProject)
  const removeProject = useProjectStore((s) => s.removeProject)

  const createAtCenter = (type: NodeType) => {
    const size = NODE_SPECS[type].size
    const center = flowApi
      ? flowApi.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
      : { x: 0, y: 0 }
    addNode(type, {
      x: Math.round(center.x - size.width / 2),
      y: Math.round(center.y - size.height / 2),
    })
  }

  return (
    <aside className="flex w-[188px] shrink-0 flex-col border-r border-line bg-surface-1">
      {/* Tabs ------------------------------------------------------------ */}
      <div className="flex shrink-0 items-center gap-0.5 border-b border-line px-1 py-1">
        {TABS.map(({ id, icon: Icon, label }) => (
          <button
            key={id}
            type="button"
            data-tab={id}
            aria-pressed={tab === id}
            className={`relative flex h-6 flex-1 items-center justify-center rounded transition-colors ${
              tab === id
                ? 'bg-surface-2 text-ink-1'
                : 'text-ink-3 hover:bg-surface-2/60 hover:text-ink-2'
            }`}
            onClick={() => setTab(id)}
            title={t(label)}
            aria-label={t(label)}
          >
            <Icon size={12} />
            {id === 'tasks' && activeTasks > 0 ? (
              <span
                className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-kind-video"
                aria-hidden
              />
            ) : null}
          </button>
        ))}
      </div>

      {tab === 'nodes' ? (
        <>
          <div className="p-2">
            <div className="flex items-center justify-between">
              <SectionLabel>{t('panel.library')}</SectionLabel>
            </div>

            <div className="mt-1.5 grid grid-cols-2 gap-1">
              {PALETTE.map(({ type, icon: Icon, label }) => (
                <button
                  key={type}
                  type="button"
                  draggable
                  data-palette={type}
                  onDragStart={(event) => {
                    event.dataTransfer.setData('application/scenvo-node', type)
                    event.dataTransfer.effectAllowed = 'copy'
                  }}
                  onClick={() => createAtCenter(type)}
                  className="group flex cursor-grab flex-col items-start gap-1 rounded-md border border-line
                    bg-surface-2/40 px-2 py-2 text-left transition-colors
                    hover:border-line-strong hover:bg-surface-2 active:cursor-grabbing"
                  title={`${t(label)} — drag onto the canvas`}
                >
                  <Icon size={13} style={{ color: KIND_COLOR[type] }} />
                  <span className="text-[11.5px] text-ink-2 group-hover:text-ink-1">{t(label)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="mx-2 h-px bg-line" />

          <div className="flex min-h-0 flex-1 flex-col p-2">
            <div className="flex items-center justify-between">
              <SectionLabel>{t('panel.projects')}</SectionLabel>
              <button
                type="button"
                className="flex h-5 w-5 items-center justify-center rounded text-ink-3
                  transition-colors hover:bg-surface-2 hover:text-ink-1"
                onClick={() => {
                  void createProject(t('app.untitled'))
                  pushToast(t('toast.projectCreated'), 'success')
                }}
                title={t('project.new')}
                aria-label={t('project.new')}
              >
                <Plus size={12} />
              </button>
            </div>

            <div className="nowheel mt-1.5 min-h-0 flex-1 space-y-0.5 overflow-y-auto scrollbar-thin">
              {projects.length === 0 ? (
                <p className="px-1 py-3 text-2xs text-ink-3">{t('project.empty')}</p>
              ) : (
                projects.map((project) => (
                  <div
                    key={project.id}
                    className={`group flex items-center gap-1 rounded-md px-1.5 py-1.5 transition-colors ${
                      project.id === activeId
                        ? 'bg-accent/10 text-ink-1'
                        : 'text-ink-2 hover:bg-surface-2'
                    }`}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => void openProject(project.id)}
                      title={project.name}
                    >
                      <span className="nowrap-ellipsis block text-[11.5px]">{project.name}</span>
                      <span className="text-2xs text-ink-3">
                        {project.nodeCount} · {relativeTime(project.updatedAt)}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-3
                        opacity-0 transition-all hover:bg-kind-danger/15 hover:text-kind-danger
                        group-hover:opacity-100"
                      onClick={() => {
                        if (window.confirm(t('confirm.deleteProject', { name: project.name }))) {
                          void removeProject(project.id).then(() =>
                            pushToast(t('toast.projectDeleted'), 'success'),
                          )
                        }
                      }}
                      title={t('project.delete')}
                      aria-label={t('project.delete')}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      ) : null}

      {tab === 'assets' ? <AssetsPanel /> : null}
      {tab === 'tasks' ? <TasksPanel /> : null}
      {tab === 'hardware' ? <HardwarePanel /> : null}

      {tab !== 'nodes' ? (
        <p className="shrink-0 border-t border-line px-2 py-1 text-[9px] text-ink-3">
          {tab === 'tasks' ? (online ? t('tasks.connected') : t('tasks.offline')) : null}
        </p>
      ) : null}
    </aside>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-2xs font-medium uppercase tracking-wider text-ink-3">{children}</span>
  )
}

/** Compact "time ago" so the project list stays one line per entry. */
function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp
  const minutes = Math.floor(diff / 60000)

  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  return `${Math.floor(days / 30)}mo`
}
