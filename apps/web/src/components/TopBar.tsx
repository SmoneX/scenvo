/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Top bar: project identity, node creation, history and view controls.
 *
 * Grouped left-to-right by how often each control is used: identity, create,
 * history, then file operations, then view and preferences. Dividers mark the
 * groups so the bar reads as four clusters rather than a row of icons.
 */

import {
  Clapperboard,
  Download,
  Eye,
  Film,
  FolderPlus,
  Image as ImageIcon,
  Languages,
  LayoutList,
  Magnet,
  Moon,
  Music,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Search,
  Sun,
  Type,
  Undo2,
  Upload,
  Wand2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { NODE_SPECS, type NodeType } from '@scenvo/core'

import { exportDocument, pickScvFile, readTextFile } from '@/lib/files'
import { useCanvasStore } from '@/store/canvasStore'
import { useProjectStore } from '@/store/projectStore'
import { useI18n, useUiStore } from '@/store/uiStore'

/** Node kinds offered in the toolbar, in the order they appear. */
const CREATE_ORDER: { type: NodeType; icon: typeof Type; label: string }[] = [
  { type: 'text', icon: Type, label: 'node.text' },
  { type: 'image', icon: ImageIcon, label: 'node.image' },
  { type: 'video', icon: Film, label: 'node.video' },
  { type: 'audio', icon: Music, label: 'node.audio' },
  { type: 'script', icon: Clapperboard, label: 'node.script' },
]

export function TopBar() {
  const { t, locale, setLocale } = useI18n()
  const doc = useCanvasStore((s) => s.doc)
  const dirty = useCanvasStore((s) => s.dirty)
  const undo = useCanvasStore((s) => s.undo)
  const redo = useCanvasStore((s) => s.redo)
  const addNode = useCanvasStore((s) => s.addNode)
  const renameDocument = useCanvasStore((s) => s.renameDocument)
  const groupSelection = useCanvasStore((s) => s.groupSelection)
  const tidyLayout = useCanvasStore((s) => s.tidyLayout)

  const theme = useUiStore((s) => s.theme)
  const toggleTheme = useUiStore((s) => s.toggleTheme)
  const setHelpOpen = useUiStore((s) => s.setHelpOpen)
  const setSearchOpen = useUiStore((s) => s.setSearchOpen)
  const setOutlineOpen = useUiStore((s) => s.setOutlineOpen)
  const outlineOpen = useUiStore((s) => s.outlineOpen)
  const libraryOpen = useUiStore((s) => s.libraryOpen)
  const setLibraryOpen = useUiStore((s) => s.setLibraryOpen)
  const inspectorOpen = useUiStore((s) => s.inspectorOpen)
  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen)
  const flowApi = useUiStore((s) => s.flowApi)
  const pushToast = useUiStore((s) => s.pushToast)
  const saving = useProjectStore((s) => s.saving)
  const importDocument = useProjectStore((s) => s.importDocument)
  const saveCurrent = useProjectStore((s) => s.saveCurrent)

  const [name, setName] = useState(doc.meta.name)
  const [editingName, setEditingName] = useState(false)
  const nameRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!editingName) setName(doc.meta.name)
  }, [doc.meta.name, editingName])

  const commitName = () => {
    setEditingName(false)
    if (name.trim()) renameDocument(name)
    else setName(doc.meta.name)
  }

  /** Places a new node near the middle of the visible canvas. */
  const createAtCenter = (type: NodeType) => {
    const size = NODE_SPECS[type].size
    const center = flowApi
      ? flowApi.screenToFlowPosition({
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        })
      : { x: 0, y: 0 }

    // Offset by half the node plus a small jitter so repeated clicks cascade
    // instead of stacking exactly on top of each other.
    const jitter = Math.random() * 40 - 20
    addNode(type, {
      x: Math.round(center.x - size.width / 2 + jitter),
      y: Math.round(center.y - size.height / 2 + jitter),
    })
  }

  const handleTidy = () => {
    const moved = tidyLayout()
    if (moved === 0) {
      pushToast(doc.nodes.length === 0 ? t('tidy.empty') : t('tidy.noop'), 'info')
    } else {
      pushToast(t('tidy.done', { count: moved }), 'success')
      // Frame the result: tidying a scattered graph is only useful if you can
      // then see the whole of it.
      window.setTimeout(() => flowApi?.fitView({ padding: 0.14, duration: 320 }), 80)
    }
  }

  const handleExport = () => {
    const fileName = exportDocument(doc)
    pushToast(t('toast.exported', { name: fileName }), 'success')
  }

  const handleImport = async () => {
    const file = await pickScvFile()
    if (!file) return

    const text = await readTextFile(file)
    const result = await importDocument(text, file.name)
    if (result.ok) {
      pushToast(t('toast.imported', { name: file.name }), 'success')
      if (result.message) pushToast(result.message, 'info')
    } else {
      pushToast(t('error.importFailed', { message: result.message ?? '' }), 'error')
    }
  }

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-surface-1 px-2.5">
      {/* Identity ------------------------------------------------------- */}
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex h-6 w-6 shrink-0 items-center justify-center">
          <svg viewBox="0 0 64 64" className="h-6 w-6" aria-hidden>
            <rect width="64" height="64" rx="14" fill="#16181D" />
            <path
              d="M19 45 C 19 31, 45 35, 45 21"
              stroke="#5B9DF9"
              strokeWidth="4"
              fill="none"
              strokeLinecap="round"
            />
            <circle cx="19" cy="45" r="5.5" fill="#4ECBB0" />
            <circle cx="45" cy="21" r="5.5" fill="#F2A65A" />
            <circle cx="32" cy="32.5" r="3" fill="#A78BFA" />
          </svg>
        </div>

        <span className="hidden text-[13px] font-medium tracking-tight text-ink-2 sm:inline">
          Scenvo
        </span>

        <span className="text-line-strong">/</span>

        <input
          ref={nameRef}
          className={`h-6 max-w-[200px] min-w-0 rounded px-1.5 text-[12.5px] font-medium
            text-ink-1 transition-colors placeholder:text-ink-3
            ${editingName ? 'bg-surface-2 ring-1 ring-accent/60' : 'bg-transparent hover:bg-surface-2'}`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={() => setEditingName(true)}
          onBlur={commitName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') {
              setName(doc.meta.name)
              setEditingName(false)
              nameRef.current?.blur()
            }
          }}
          placeholder={t('app.renamePlaceholder')}
          aria-label={t('app.rename')}
        />

        <SaveIndicator dirty={dirty} saving={saving} />
      </div>

      <div className="divider-x" />

      {/* Node creation -------------------------------------------------- */}
      <div className="flex items-center gap-0.5">
        {CREATE_ORDER.map(({ type, icon: Icon, label }) => (
          <button
            key={type}
            type="button"
            className="btn h-7 w-7 justify-center px-0"
            onClick={() => createAtCenter(type)}
            title={t(label as never)}
            aria-label={t(label as never)}
          >
            <Icon size={14} />
          </button>
        ))}

        <button
          type="button"
          className="btn h-7 w-7 justify-center px-0"
          onClick={() => groupSelection()}
          title={t('action.group')}
          aria-label={t('action.group')}
        >
          <FolderPlus size={14} />
        </button>
      </div>

      <div className="divider-x" />

      {/* History and layout --------------------------------------------- */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className="btn h-7 w-7 justify-center px-0"
          onClick={undo}
          title={t('action.undo')}
          aria-label={t('action.undo')}
        >
          <Undo2 size={14} />
        </button>
        <button
          type="button"
          className="btn h-7 w-7 justify-center px-0"
          onClick={redo}
          title={t('action.redo')}
          aria-label={t('action.redo')}
        >
          <Redo2 size={14} />
        </button>

        <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />

        <button
          type="button"
          data-action="tidy"
          className="btn h-7 gap-1 px-1.5"
          onClick={handleTidy}
          title={t('action.tidy')}
          aria-label={t('action.tidy')}
        >
          <Wand2 size={13} />
          <span className="hidden xl:inline">{t('action.tidy')}</span>
        </button>
      </div>

      <div className="flex-1" />

      {/* Files ---------------------------------------------------------- */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className="btn h-7 gap-1"
          onClick={() => void handleImport()}
          title={t('action.import')}
          aria-label={t('action.import')}
        >
          <Upload size={13} />
          <span className="hidden lg:inline">{t('action.import')}</span>
        </button>
        <button
          type="button"
          className="btn h-7 gap-1"
          onClick={handleExport}
          title={t('action.export')}
          aria-label={t('action.export')}
        >
          <Download size={13} />
          <span className="hidden lg:inline">{t('action.export')}</span>
        </button>
        <button
          type="button"
          className="btn h-7 w-7 justify-center px-0"
          onClick={() => void saveCurrent()}
          title={t('action.save')}
          aria-label={t('action.save')}
        >
          <Save size={14} />
        </button>
      </div>

      <div className="divider-x" />

      {/* View ----------------------------------------------------------- */}
      <div className="flex items-center gap-0.5">
        {/* Panel visibility first: these are the two controls that give the
            canvas back its width, and they sit left of the things you toggle
            while looking at the canvas itself. */}
        <button
          type="button"
          data-action="toggle-library"
          className={`btn h-7 w-7 justify-center px-0 ${libraryOpen ? 'btn-active' : ''}`}
          onClick={() => setLibraryOpen(!libraryOpen)}
          title={libraryOpen ? t('panel.hideLibrary') : t('panel.showLibrary')}
          aria-label={libraryOpen ? t('panel.hideLibrary') : t('panel.showLibrary')}
          aria-pressed={libraryOpen}
        >
          <PanelLeft size={14} />
        </button>

        <button
          type="button"
          data-action="toggle-outline"
          className={`btn h-7 w-7 justify-center px-0 ${outlineOpen ? 'btn-active' : ''}`}
          onClick={() => setOutlineOpen(!outlineOpen)}
          title={t('action.outline')}
          aria-label={t('action.outline')}
          aria-pressed={outlineOpen}
        >
          <LayoutList size={14} />
        </button>

        <ViewToggles />

        <button
          type="button"
          className="btn h-7 w-7 justify-center px-0"
          onClick={() => setSearchOpen(true)}
          title={t('action.search')}
          aria-label={t('action.search')}
        >
          <Search size={14} />
        </button>

        <button
          type="button"
          data-action="toggle-inspector"
          className={`btn h-7 w-7 justify-center px-0 ${inspectorOpen ? 'btn-active' : ''}`}
          onClick={() => setInspectorOpen(!inspectorOpen)}
          title={inspectorOpen ? t('panel.hideInspector') : t('panel.showInspector')}
          aria-label={inspectorOpen ? t('panel.hideInspector') : t('panel.showInspector')}
          aria-pressed={inspectorOpen}
        >
          <PanelRight size={14} />
        </button>
      </div>

      <div className="divider-x" />

      {/* Preferences ---------------------------------------------------- */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className="btn h-7 w-7 justify-center px-0"
          onClick={toggleTheme}
          title={t('action.theme')}
          aria-label={t('action.theme')}
        >
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>
        <button
          type="button"
          className="btn h-7 gap-1 px-1.5 text-2xs"
          onClick={() => setLocale(locale === 'zh' ? 'en' : 'zh')}
          title={t('action.language')}
          aria-label={t('action.language')}
        >
          <Languages size={13} />
          {locale === 'zh' ? '中' : 'EN'}
        </button>
        <button
          type="button"
          className="btn h-7 w-7 justify-center px-0"
          onClick={() => setHelpOpen(true)}
          title={t('action.help')}
          aria-label={t('action.help')}
        >
          <span className="text-[11px] font-medium">?</span>
        </button>
      </div>
    </header>
  )
}

/** Snap, connection visibility and read-only, grouped as view state. */
function ViewToggles() {
  const { t } = useI18n()
  const snapEnabled = useUiStore((s) => s.snapEnabled)
  const toggleSnap = useUiStore((s) => s.toggleSnap)
  const edgesVisible = useUiStore((s) => s.edgesVisible)
  const toggleEdges = useUiStore((s) => s.toggleEdges)
  const readOnly = useUiStore((s) => s.readOnly)
  const setReadOnly = useUiStore((s) => s.setReadOnly)

  return (
    <>
      <button
        type="button"
        data-action="toggle-snap"
        className={`btn h-7 w-7 justify-center px-0 ${snapEnabled ? 'btn-active' : ''}`}
        onClick={toggleSnap}
        title={`${t('action.toggleSnap')} — ${snapEnabled ? t('status.snapOn') : t('status.snapOff')}`}
        aria-label={t('action.toggleSnap')}
        aria-pressed={snapEnabled}
      >
        <Magnet size={14} />
      </button>

      <button
        type="button"
        data-action="toggle-edges"
        className={`btn h-7 w-7 justify-center px-0 ${edgesVisible ? 'btn-active' : ''}`}
        onClick={toggleEdges}
        title={t('action.toggleEdges')}
        aria-label={t('action.toggleEdges')}
        aria-pressed={edgesVisible}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
          <path
            d="M3 12.5C3 8 13 8 13 3.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeDasharray={edgesVisible ? undefined : '2.5 2.5'}
          />
          <circle cx="3" cy="12.5" r="1.6" fill="currentColor" />
          <circle cx="13" cy="3.5" r="1.6" fill="currentColor" />
        </svg>
      </button>

      <button
        type="button"
        data-action="toggle-readonly"
        className={`btn h-7 w-7 justify-center px-0 ${readOnly ? 'btn-active' : ''}`}
        onClick={() => setReadOnly(!readOnly)}
        title={t('action.readOnly')}
        aria-label={t('action.readOnly')}
        aria-pressed={readOnly}
      >
        <Eye size={14} />
      </button>
    </>
  )
}

/** Small dot plus label, so the save state is readable without a tooltip. */
function SaveIndicator({ dirty, saving }: { dirty: boolean; saving: boolean }) {
  const { t } = useI18n()

  const label = saving ? t('app.saving') : dirty ? t('app.unsaved') : t('app.saved')
  const color = saving ? 'bg-ink-3' : dirty ? 'bg-kind-video' : 'bg-kind-script'

  return (
    <span className="hidden items-center gap-1 text-2xs text-ink-3 md:flex" title={t('app.localOnly')}>
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} />
      {label}
    </span>
  )
}
