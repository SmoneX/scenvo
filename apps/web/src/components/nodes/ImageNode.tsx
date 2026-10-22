/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NodeProps } from '@xyflow/react'
import { Crop, Frame, ImagePlus, Loader2, Maximize2 } from 'lucide-react'
import { useState } from 'react'

import { FULL_CROP, type CropRect, type ImageNodeData } from '@scenvo/core'

import { CropDialog } from '../CropDialog'
import { NodeShell, useStoreNode } from './NodeShell'
import { useElementSize } from '@/hooks/useElementSize'
import { useMediaImport } from '@/hooks/useMediaImport'
import { assetBlob, cropBlobToFile, cropFileName } from '@/lib/cropTool'
import { importFile } from '@/lib/media'
import { useCanvasStore } from '@/store/canvasStore'
import { useI18n, useUiStore } from '@/store/uiStore'

export function ImageNode(props: NodeProps) {
  const node = useStoreNode(props.id, 'image')
  const updateNodeData = useCanvasStore((s) => s.updateNodeData)
  const applyMedia = useCanvasStore((s) => s.applyMedia)
  const addLinkedNode = useCanvasStore((s) => s.addLinkedNode)
  const pushToast = useUiStore((s) => s.pushToast)
  const { t } = useI18n()
  const media = useMediaImport(props.id, 'image')
  const [cropping, setCropping] = useState(false)
  const [producing, setProducing] = useState(false)

  const data = (node?.data ?? {}) as ImageNodeData
  const hasImage = Boolean(data.previewUrl)
  const crop = data.crop

  const metaParts: string[] = []
  if (data.width && data.height) {
    const w = Math.round((crop?.width ?? 1) * data.width)
    const h = Math.round((crop?.height ?? 1) * data.height)
    metaParts.push(`${w} × ${h}`)
    if (crop) metaParts.push(t('image.cropped'))
  }
  const meta = metaParts.length > 0 ? metaParts.join(' · ') : undefined

  /**
   * Writes the crop to a new asset and a new node, wired to this one.
   *
   * The long edge scales with the crop, so a 320px thumbnail is cropped at
   * thumbnail quality; the store keeps the original blob, which is what
   * `assetBlob` reads, so the output is always source resolution.
   */
  const produce = async (nextCrop: CropRect) => {
    if (!node) return
    setProducing(true)
    try {
      const blob = await assetBlob(data.assetId)
      const file = await cropBlobToFile(blob, nextCrop, cropFileName(data.fileName))
      const imported = await importFile(file)

      addLinkedNode(
        node.id,
        'image',
        { x: node.position.x + node.size.width + 72, y: node.position.y },
        {
          assetId: imported.assetId,
          previewUrl: imported.previewUrl,
          fileName: imported.name,
          mime: imported.mime,
          width: imported.width,
          height: imported.height,
          fit: 'contain',
          alt: data.alt ?? '',
        },
      )

      setCropping(false)
      pushToast(t('image.cropDone'), 'success')
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('image.cropFailed'), 'error')
    } finally {
      setProducing(false)
    }
  }

  return (
    <>
      <NodeShell
        rfProps={props}
        nodeType="image"
        title={node?.title ?? data.fileName ?? t('node.image')}
        icon={<ImagePlus size={11} />}
        flush
        meta={meta}
        // Drop target for the whole node: on an empty node this fills it, on a
        // filled one it replaces the picture.
        onFileDrop={(file) => void media.accept(file)}
        headerRight={
          hasImage ? (
            <>
              <button
                type="button"
                data-action="image-fit-frame"
                className="nodrag flex h-5 w-5 items-center justify-center rounded text-ink-2 transition-colors hover:bg-black/10 hover:text-ink-1"
                // Empty patch on purpose: `applyMedia` derives the frame from the
                // dimensions and crop already on the node, so re-fitting is the
                // same write as loading a file.
                onClick={() => applyMedia(props.id, {}, { label: 'Fit node to picture' })}
                title={t('image.fitFrame')}
                aria-label={t('image.fitFrame')}
              >
                <Frame size={10} />
              </button>
              <button
                type="button"
                className="nodrag flex h-5 w-5 items-center justify-center rounded text-ink-2 transition-colors hover:bg-black/10 hover:text-ink-1"
                onClick={() =>
                  updateNodeData(props.id, {
                    fit: data.fit === 'cover' ? 'contain' : 'cover',
                  })
                }
                title={data.fit === 'cover' ? t('image.fit') : t('image.fill')}
                aria-label={t('image.fitToggle')}
              >
                <Maximize2 size={10} />
              </button>
              <button
                type="button"
                data-action="crop-image"
                className="nodrag flex h-5 w-5 items-center justify-center rounded text-ink-2 transition-colors hover:bg-black/10 hover:text-ink-1"
                onClick={() => setCropping(true)}
                title={t('image.crop')}
                aria-label={t('image.crop')}
              >
                <Crop size={10} />
              </button>
            </>
          ) : null
        }
      >
        {hasImage ? (
          <ImageCanvas
            src={data.previewUrl ?? ''}
            alt={data.alt ?? data.fileName ?? ''}
            fit={data.fit ?? 'contain'}
            rotation={data.rotation ?? 0}
            flipX={data.flipX ?? false}
            flipY={data.flipY ?? false}
            crop={crop}
            imageWidth={data.width ?? 0}
            imageHeight={data.height ?? 0}
          />
        ) : (
          <button
            type="button"
            className="nodrag flex h-full w-full flex-col items-center justify-center gap-2 rounded-md
              border border-dashed border-line-strong bg-surface-2/40 text-center
              transition-colors hover:border-kind-image/70"
            onClick={() => void media.browse()}
          >
            {media.busy ? (
              <Loader2 size={20} className="animate-spin text-kind-image" />
            ) : (
              <ImagePlus size={20} className="text-ink-3" />
            )}
            <span className="text-[11.5px] text-ink-2">{t('node.image.empty')}</span>
            <span className="text-2xs text-ink-3">{t('node.image.emptyHint')}</span>
          </button>
        )}
      </NodeShell>

      {hasImage ? (
        <CropDialog
          open={cropping}
          imageUrl={data.previewUrl ?? ''}
          imageWidth={data.width ?? 1}
          imageHeight={data.height ?? 1}
          initialCrop={crop}
          busy={producing}
          onCancel={() => setCropping(false)}
          onApply={(next) => {
            // Through `applyMedia` so the frame follows the crop: cutting a
            // landscape photo down to a portrait slice should give a portrait
            // node, not a portrait picture inside a wide box.
            applyMedia(props.id, { crop: next }, { label: 'Crop image' })
            setCropping(false)
          }}
          onProduce={(next) => void produce(next)}
        />
      ) : null}
    </>
  )
}

interface ImageCanvasProps {
  src: string
  alt: string
  fit: 'contain' | 'cover'
  rotation: 0 | 90 | 180 | 270
  flipX: boolean
  flipY: boolean
  crop?: CropRect
  imageWidth: number
  imageHeight: number
}

/**
 * Renders the image with its crop and view transform applied.
 *
 * The box is measured rather than assumed: a node can be resized to any shape,
 * and the only way to keep a crop at its own aspect while staying inside that
 * box is to compute the fit from real pixels. Layout is then a plain
 * scale-and-offset — no `object-fit` guesswork, which cannot express "show this
 * sub-rectangle".
 *
 * A quarter turn swaps the box's width and height, because sizing to the
 * container first and rotating afterwards clips two of the four edges.
 */
function ImageCanvas({
  src,
  alt,
  fit,
  rotation,
  flipX,
  flipY,
  crop,
  imageWidth,
  imageHeight,
}: ImageCanvasProps) {
  const [ref, size] = useElementSize<HTMLDivElement>()

  const region = crop ?? FULL_CROP
  const sourceW = imageWidth > 0 ? imageWidth : 1
  const sourceH = imageHeight > 0 ? imageHeight : 1

  // The cropped region, in source pixels.
  const cropW = region.width * sourceW
  const cropH = region.height * sourceH

  const quarterTurn = rotation === 90 || rotation === 270
  const availableW = quarterTurn ? size.height : size.width
  const availableH = quarterTurn ? size.width : size.height

  const scale =
    availableW > 0 && availableH > 0
      ? fit === 'cover'
        ? Math.max(availableW / cropW, availableH / cropH)
        : Math.min(availableW / cropW, availableH / cropH)
      : 0

  const boxW = cropW * scale
  const boxH = cropH * scale

  const transform = [
    `rotate(${rotation}deg)`,
    flipX ? 'scaleX(-1)' : '',
    flipY ? 'scaleY(-1)' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden bg-black/15">
      {scale > 0 ? (
        <div
          className="absolute overflow-hidden"
          style={{
            width: boxW,
            height: boxH,
            left: '50%',
            top: '50%',
            translate: '-50% -50%',
            transform,
          }}
        >
          <img
            src={src}
            alt={alt}
            className="drag-none pointer-events-none absolute select-none"
            style={{
              // The image is laid out full-size inside the box and shifted so
              // the crop's origin lands at the box's top-left corner.
              width: boxW / region.width,
              height: boxH / region.height,
              left: -(region.x / region.width) * boxW,
              top: -(region.y / region.height) * boxH,
              maxWidth: 'none',
            }}
            draggable={false}
          />
        </div>
      ) : null}
    </div>
  )
}
