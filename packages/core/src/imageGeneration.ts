/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 *
 * Image parameters for the Qwen 2.1 turbo-9 workflow.
 *
 * One node carries four jobs — a plain edit, outpainting, object removal and a
 * masked repaint — because they share the same model, sampler and step count and
 * differ only in the image handed to the encoder and the prompt. `mode` picks
 * that branch; the rest of the parameters mean the same thing in every branch.
 *
 * `resolution` is the square-equivalent pixel budget the reference is scaled to.
 * Zero keeps the source size, which is what an edit that must not resample
 * anything wants. There is deliberately no aspect control: the latent takes the
 * first reference's shape, so the picture decides the frame — for outpainting
 * that picture is the padded canvas.
 */

/** Which turbo workflow a run uses. */
export type ImageMode = 'edit' | 'outpaint' | 'remove' | 'inpaint'

export const IMAGE_MODES: readonly ImageMode[] = ['edit', 'outpaint', 'remove', 'inpaint']

export interface ImagePad {
  /** Expansion on each side, as a percentage of the source width/height. */
  left: number
  top: number
  right: number
  bottom: number
}

export interface ImageEditParams {
  /** Which of the four turbo workflows to run. */
  mode: ImageMode
  /** Square-equivalent target in pixels, or 0 to keep the source size. */
  resolution: number
  /** `null` means "pick a fresh seed for every run". */
  seed: number | null
  /** Outpaint border, ignored by the other modes. */
  pad: ImagePad
}

export interface ImageResolutionPreset {
  /** Square-equivalent pixel budget. */
  value: number
  label: string
}

/**
 * Tiers above and below the workflow's own 1024 default.
 *
 * The turbo model is tuned around one megapixel; going far past it costs time
 * without buying detail the edit does not have.
 */
export const IMAGE_RESOLUTION_PRESETS: readonly ImageResolutionPreset[] = [
  { value: 768, label: '768' },
  { value: 1024, label: '1K' },
  { value: 1328, label: '1.3K' },
  { value: 1536, label: '1.5K' },
]

/** The sentinel `resolution` value that keeps the source size. */
export const IMAGE_SOURCE_RESOLUTION = 0

/** TextEncodeQwenImage21 aligns every reference size to this multiple. */
export const IMAGE_RESOLUTION_MULTIPLE = 32

export const IMAGE_RESOLUTION_RANGE = { min: 256, max: 2048 }

/** ComfyUI's RandomNoise accepts wider values; this is the canvas' safe range. */
export const IMAGE_SEED_MAX = 0x7fffffff

/** Outpaint borders are clamped to this percentage of the source dimension. */
export const IMAGE_PAD_RANGE = { min: 0, max: 200 }

/**
 * One outpaint border in pixels, on the 8px grid `ImagePadForOutpaint` expects.
 *
 * Shared with the node panel's size hint so the number it shows is the number
 * the workflow actually pads.
 */
export function outpaintPadPixels(size: number, percent: number): number {
  if (percent <= 0) return 0
  return Math.max(8, Math.round((size * percent) / 100 / 8) * 8)
}

/** Padded canvas for an outpaint run, from the source size and border percents. */
export function outpaintSize(
  source: { width: number; height: number },
  pad: ImagePad,
): { width: number; height: number } {
  const growW = (percent: number) => outpaintPadPixels(source.width, percent)
  const growH = (percent: number) => outpaintPadPixels(source.height, percent)
  return {
    width: source.width + growW(pad.left) + growW(pad.right),
    height: source.height + growH(pad.top) + growH(pad.bottom),
  }
}

/**
 * Size `TextEncodeQwenImage21` settles on for a picture.
 *
 * The encoder resizes every reference to about `resolution` squared pixels and
 * rounds each side to `IMAGE_RESOLUTION_MULTIPLE`; zero keeps the native size on
 * the same grid. Masked workflows VAE-encode a latent at exactly this size, so
 * they share the formula instead of guessing and drifting from the reference.
 */
export function qwenWorkingSize(
  source: { width: number; height: number },
  resolution: number,
): { width: number; height: number } {
  const width = Math.max(1, Math.round(source.width))
  const height = Math.max(1, Math.round(source.height))
  const align = (value: number) =>
    Math.max(
      IMAGE_RESOLUTION_MULTIPLE,
      Math.round(value / IMAGE_RESOLUTION_MULTIPLE) * IMAGE_RESOLUTION_MULTIPLE,
    )

  if (resolution <= IMAGE_SOURCE_RESOLUTION) {
    return { width: align(width), height: align(height) }
  }

  const ratio = width / height
  return {
    width: align(Math.sqrt(resolution * resolution * ratio)),
    height: align(Math.sqrt((resolution * resolution) / ratio)),
  }
}

export const DEFAULT_IMAGE_PARAMS: ImageEditParams = {
  mode: 'edit',
  resolution: 1024,
  seed: null,
  // Enough room to extend a portrait into a wider frame without a wall of gray.
  pad: { left: 15, top: 15, right: 15, bottom: 15 },
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function normalizePad(pad: Partial<ImagePad> | undefined, fallback: ImagePad): ImagePad {
  const side = (key: keyof ImagePad) => {
    const value = pad?.[key]
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback[key]
    return clamp(Math.round(value), IMAGE_PAD_RANGE.min, IMAGE_PAD_RANGE.max)
  }
  return {
    left: side('left'),
    top: side('top'),
    right: side('right'),
    bottom: side('bottom'),
  }
}

/** Clamps a hand-edited value into what the workflow accepts. */
export function normalizeImageParams(
  params: Partial<ImageEditParams> | undefined,
): ImageEditParams {
  const input = params ?? {}

  let resolution: number
  if (typeof input.resolution === 'number' && Number.isFinite(input.resolution)) {
    resolution =
      input.resolution <= IMAGE_SOURCE_RESOLUTION
        ? IMAGE_SOURCE_RESOLUTION
        : clamp(
            Math.round(input.resolution / IMAGE_RESOLUTION_MULTIPLE) * IMAGE_RESOLUTION_MULTIPLE,
            IMAGE_RESOLUTION_RANGE.min,
            IMAGE_RESOLUTION_RANGE.max,
          )
  } else {
    resolution = DEFAULT_IMAGE_PARAMS.resolution
  }

  const seed =
    input.seed === null || input.seed === undefined
      ? null
      : clamp(Math.round(input.seed), 0, IMAGE_SEED_MAX)

  const mode = IMAGE_MODES.includes(input.mode as ImageMode)
    ? (input.mode as ImageMode)
    : DEFAULT_IMAGE_PARAMS.mode

  return {
    mode,
    resolution,
    seed,
    pad: normalizePad(input.pad, DEFAULT_IMAGE_PARAMS.pad),
  }
}

/** One-line summary for the node header. */
export function describeImageParams(params: ImageEditParams): string {
  const size =
    params.resolution === IMAGE_SOURCE_RESOLUTION ? 'source size' : `${params.resolution}px`
  return `${params.mode} · ${size} · ${params.seed ?? 'random seed'}`
}
