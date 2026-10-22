/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Project lifecycle: listing, opening, saving and the autosave loop.
 */

import { create } from 'zustand'

import { createDocument, fromScv, toScv, type ScenvoDocument } from '@scenvo/core'

import { useCanvasStore } from './canvasStore'
import {
  collectGarbage,
  deleteProject,
  getProject,
  isPersistenceAvailable,
  listProjects,
  putProject,
  type ProjectRecord,
} from '@/lib/db'

export interface ProjectSummary {
  id: string
  name: string
  updatedAt: number
  createdAt: number
  nodeCount: number
}

interface ProjectStore {
  projects: ProjectSummary[]
  /** True while the initial IndexedDB scan is running. */
  loading: boolean
  saving: boolean
  lastError: string | null

  refresh: () => Promise<void>
  saveCurrent: () => Promise<void>
  openProject: (id: string) => Promise<boolean>
  createProject: (name?: string) => Promise<void>
  duplicateProject: (id: string) => Promise<void>
  removeProject: (id: string) => Promise<void>
  importDocument: (text: string, fileName: string) => Promise<{ ok: boolean; message?: string }>
}

function summarize(record: ProjectRecord): ProjectSummary {
  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    nodeCount: record.doc.nodes.length,
  }
}

/** Autosave debounce. Long enough to survive typing, short enough to be safe. */
const AUTOSAVE_DELAY = 1200

let autosaveTimer: ReturnType<typeof setTimeout> | null = null

export const useProjectStore = create<ProjectStore>((set, get) => ({
  projects: [],
  loading: true,
  saving: false,
  lastError: null,

  refresh: async () => {
    if (!isPersistenceAvailable()) {
      set({ loading: false, lastError: 'This browser does not support local storage.' })
      return
    }

    try {
      const records = await listProjects()
      set({ projects: records.map(summarize), loading: false, lastError: null })
    } catch (error) {
      set({ loading: false, lastError: (error as Error).message })
    }
  },

  saveCurrent: async () => {
    const canvas = useCanvasStore.getState()
    const doc = canvas.doc

    set({ saving: true })
    try {
      const now = Date.now()
      const existing = await getProject(doc.meta.id)

      await putProject({
        id: doc.meta.id,
        name: doc.meta.name,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        doc,
        thumbnail: existing?.thumbnail,
      })

      canvas.markSaved(doc.meta.id)
      set({ saving: false, lastError: null })
      await get().refresh()
    } catch (error) {
      set({ saving: false, lastError: (error as Error).message })
    }
  },

  openProject: async (id) => {
    const record = await getProject(id)
    if (!record) {
      set({ lastError: 'Project not found in local storage.' })
      return false
    }
    useCanvasStore.getState().loadDocument(record.doc, id)
    return true
  },

  createProject: async (name) => {
    const doc = createDocument(name)
    useCanvasStore.getState().loadDocument(doc, doc.meta.id)
    await get().saveCurrent()
  },

  duplicateProject: async (id) => {
    const record = await getProject(id)
    if (!record) return

    const copy: ScenvoDocument = structuredClone(record.doc)
    copy.meta = {
      ...copy.meta,
      id: `prj_${Math.random().toString(36).slice(2, 12)}`,
      name: `${record.name} copy`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    await putProject({
      id: copy.meta.id,
      name: copy.meta.name,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      doc: copy,
    })
    await get().refresh()
  },

  removeProject: async (id) => {
    await deleteProject(id)

    const canvas = useCanvasStore.getState()
    if (canvas.doc.meta.id === id) {
      const remaining = await listProjects()
      const next = remaining[0]
      if (next) {
        canvas.loadDocument(next.doc, next.id)
      } else {
        const fresh = createDocument()
        canvas.loadDocument(fresh, fresh.meta.id)
        await putProject({
          id: fresh.meta.id,
          name: fresh.meta.name,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          doc: fresh,
        })
      }
    }

    await collectGarbage()
    await get().refresh()
  },

  importDocument: async (text, fileName) => {
    const result = fromScv(text)
    if (!result.ok) return { ok: false, message: result.error }

    const doc = result.document

    // An imported file may collide with an existing project id. Re-key it so
    // importing never silently overwrites the project the user has open.
    const existing = await getProject(doc.meta.id)
    if (existing) {
      doc.meta.id = `prj_${Math.random().toString(36).slice(2, 12)}`
      if (!doc.meta.name?.trim()) doc.meta.name = fileName.replace(/\.scv$/i, '')
    }

    useCanvasStore.getState().loadDocument(doc, doc.meta.id)
    await get().saveCurrent()

    const warning =
      result.warnings.length > 0 ? `${result.warnings.length} notice(s) on import.` : undefined
    return { ok: true, message: warning }
  },
}))

/**
 * Starts the autosave loop. Returns an unsubscribe function.
 *
 * The subscription fires on every document change but only schedules a save
 * once the canvas has been idle for `AUTOSAVE_DELAY`, so dragging a node does
 * not write to IndexedDB on every pointer move.
 */
export function startAutosave(): () => void {
  const unsubscribe = useCanvasStore.subscribe((state, previous) => {
    if (state.doc === previous.doc) return
    if (!state.dirty) return

    if (autosaveTimer) clearTimeout(autosaveTimer)
    autosaveTimer = setTimeout(() => {
      autosaveTimer = null
      void useProjectStore.getState().saveCurrent()
    }, AUTOSAVE_DELAY)
  })

  return () => {
    if (autosaveTimer) {
      clearTimeout(autosaveTimer)
      autosaveTimer = null
    }
    unsubscribe()
  }
}

/** Serialises the open document, used by the export action. */
export function currentScv(): { text: string; name: string } {
  const doc = useCanvasStore.getState().doc
  return { text: toScv(doc), name: doc.meta.name }
}
