/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Audio node.
 *
 * A waveform is a horizontal object, so the node is long and low: one row with a
 * play button, the waveform, and the elapsed time. The older layout stacked a
 * transport row, a caption row and a footer that repeated the duration already
 * shown in the header — three rows of chrome around one 40px picture.
 *
 * The waveform is a single SVG path rather than a bar per sample. A ten-minute
 * track has hundreds of peaks, and hundreds of `<span>` elements per audio node
 * is a lot of layout for a decoration: one path, drawn twice (played and
 * unplayed) and clipped against the playhead, stays sharp at any node width.
 */

import type { NodeProps } from '@xyflow/react'
import { Loader2, Music, Pause, Play } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { AudioNodeData } from '@scenvo/core'

import { NodeShell, useStoreNode } from './NodeShell'
import { useMediaImport } from '@/hooks/useMediaImport'
import { formatDuration } from '@/lib/media'
import { useI18n } from '@/store/uiStore'

/**
 * Fallback shape used when a file could not be decoded for waveform data.
 *
 * Deliberately flat: a file whose bytes never reached the decoder should look
 * like an empty track, not like a convincing sine wave that turns out to be
 * decoration. `data-wave="placeholder"` marks it so a test can tell the two
 * apart.
 */
const PLACEHOLDER_WAVE = Array.from({ length: 48 }, () => 0.14)

/** Vertical space the wave uses, in the path's own 0–100 units. */
const WAVE_CENTER = 50
const WAVE_AMPLITUDE = 44

export function AudioNode(props: NodeProps) {
  const node = useStoreNode(props.id, 'audio')
  const { t } = useI18n()
  const media = useMediaImport(props.id, 'audio')

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)

  const data = (node?.data ?? {}) as AudioNodeData
  const hasAudio = Boolean(data.previewUrl)

  const hasWaveform = Boolean(data.waveform?.length)
  const wave = hasWaveform ? (data.waveform as number[]) : PLACEHOLDER_WAVE

  // Stop playback when the source changes or the node unmounts, otherwise a
  // deleted node keeps playing from a detached element.
  useEffect(() => {
    return () => {
      const el = audioRef.current
      if (el) {
        el.pause()
        el.src = ''
      }
    }
  }, [])

  useEffect(() => {
    setPlaying(false)
    setProgress(0)
  }, [data.previewUrl])

  /**
   * One path for the whole waveform.
   *
   * Each sample becomes a vertical segment at its own x, drawn in a 0–100 box
   * that the SVG stretches to whatever the node's width is. `non-scaling-stroke`
   * keeps the line weight readable no matter how wide the node gets.
   */
  const wavePath = useMemo(() => {
    if (wave.length === 0) return ''
    const step = 100 / wave.length
    const segments: string[] = []
    for (let index = 0; index < wave.length; index += 1) {
      const peak = Math.max(0.02, Math.min(1, wave[index] ?? 0))
      const x = (index + 0.5) * step
      const half = (peak * WAVE_AMPLITUDE) / 2
      segments.push(
        `M${x.toFixed(2)} ${(WAVE_CENTER - half).toFixed(2)} L${x.toFixed(2)} ${(WAVE_CENTER + half).toFixed(2)}`,
      )
    }
    return segments.join(' ')
  }, [wave])

  const toggle = useCallback(() => {
    const el = audioRef.current
    if (!el) return
    if (el.paused) {
      void el.play()
      setPlaying(true)
    } else {
      el.pause()
      setPlaying(false)
    }
  }, [])

  const seek = (fraction: number) => {
    const el = audioRef.current
    if (!el || !Number.isFinite(el.duration) || el.duration === 0) return
    const next = Math.max(0, Math.min(1, fraction))
    el.currentTime = next * el.duration
    setProgress(next)
  }

  return (
    <NodeShell
      rfProps={props}
      nodeType="audio"
      title={node?.title ?? data.fileName ?? t('node.audio')}
      icon={<Music size={11} />}
      // No meta footer: the row already shows elapsed and total time, and at
      // 78px tall a third line of chrome is a quarter of the node.
      flush
      onFileDrop={(file) => void media.accept(file)}
    >
      {hasAudio ? (
        <div className="flex h-full w-full items-center gap-2 px-2.5">
          <audio
            ref={audioRef}
            src={data.previewUrl}
            preload="metadata"
            onTimeUpdate={(event) => {
              const el = event.currentTarget
              if (el.duration > 0) setProgress(el.currentTime / el.duration)
            }}
            onEnded={() => {
              setPlaying(false)
              setProgress(0)
            }}
          />

          <button
            type="button"
            data-audio-play
            className="nodrag flex h-6 w-6 shrink-0 items-center justify-center rounded-full
              bg-kind-audio/20 text-kind-audio transition-colors hover:bg-kind-audio/30"
            onClick={toggle}
            aria-label={playing ? t('audio.pause') : t('audio.play')}
          >
            {playing ? <Pause size={12} /> : <Play size={12} className="ml-0.5" />}
          </button>

          <div
            data-wave={hasWaveform ? 'real' : 'placeholder'}
            className="nodrag relative h-6 min-w-0 flex-1 cursor-pointer overflow-hidden rounded-sm
              bg-surface-2/40"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              seek((event.clientX - rect.left) / rect.width)
            }}
            role="slider"
            aria-label={t('audio.seek')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight') seek(progress + 0.05)
              if (event.key === 'ArrowLeft') seek(progress - 0.05)
            }}
          >
            <svg
              className="absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden
            >
              {/* Unplayed: the whole track, dimmed. */}
              <path
                d={wavePath}
                stroke="var(--line-strong)"
                strokeWidth={2}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                fill="none"
              />
              {/* Played: the same path, clipped at the playhead. */}
              <path
                d={wavePath}
                stroke="#A78BFA"
                strokeWidth={2}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                fill="none"
                style={{ clipPath: `inset(0 ${(1 - progress) * 100}% 0 0)` }}
              />
              {/* The playhead itself, so the position reads without measuring bars. */}
              {progress > 0 && progress < 1 ? (
                <line
                  x1={progress * 100}
                  y1={0}
                  x2={progress * 100}
                  y2={100}
                  stroke="#A78BFA"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  opacity={0.8}
                />
              ) : null}
            </svg>
          </div>

          <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-3">
            {data.duration ? formatDuration(data.duration * progress) : '0s'}
            <span className="opacity-60">
              {' / '}
              {data.duration ? formatDuration(data.duration) : '—'}
            </span>
          </span>
        </div>
      ) : (
        <button
          type="button"
          className="nodrag flex h-full w-full items-center justify-center gap-2 rounded-md
            border border-dashed border-line-strong bg-surface-2/40 text-center
            transition-colors hover:border-kind-audio/70"
          onClick={() => void media.browse()}
        >
          {media.busy ? (
            <Loader2 size={16} className="animate-spin text-kind-audio" />
          ) : (
            <Music size={16} className="text-ink-3" />
          )}
          <span className="text-[11.5px] text-ink-2">{t('node.audio.empty')}</span>
          <span className="text-2xs text-ink-3">{t('node.audio.emptyHint')}</span>
        </button>
      )}
    </NodeShell>
  )
}
