'use client'

import { useState, type CSSProperties } from 'react'
import Image from 'next/image'
import styles from './flatlay.module.css'
import { ImageOff } from 'lucide-react'
import type { WardrobeItem } from '@/src/lib/outfit/engine'
import type { OutfitCanvasVariant } from '@/src/components/outfit/OutfitCanvas'
import { shouldBypassWardrobeImageOptimization } from '@/src/lib/media/image-policy'
import { composeOutfit } from '@/src/lib/outfit/composition'
import { resolveCalibrationPilotImageUrl } from '@/src/lib/media/calibration-pilot'

function FlatLayGarment({
  item,
  isThumbnail,
  calibration,
}: {
  item: WardrobeItem
  isThumbnail?: boolean
  calibration?: boolean
}) {
  const [direct, setDirect] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const rawUrl = item.image_url
  const imageUrl = calibration ? resolveCalibrationPilotImageUrl(rawUrl) : rawUrl
  const isFailed = Boolean(failedUrl && (failedUrl === imageUrl || failedUrl === rawUrl))

  if (isFailed || !imageUrl) {
    return (
      <div
        role="img"
        aria-label={`${item.display_name} image unavailable`}
        data-image-state="error"
        className="flex size-full flex-col items-center justify-center gap-1 rounded-lg bg-[#ded5ca]/70 p-1 text-center text-[#6d6257]"
      >
        <ImageOff aria-hidden="true" className={isThumbnail ? 'size-3.5' : 'size-5'} strokeWidth={1.4} />
        {!isThumbnail && <span className="text-[10px] leading-tight line-clamp-2">{item.display_name}</span>}
      </div>
    )
  }

  const bypass = direct || shouldBypassWardrobeImageOptimization(imageUrl)
  return (
    <div className="relative size-full" data-image-state={loaded ? 'loaded' : 'loading'}>
      {!loaded && <div aria-hidden="true" className="absolute inset-2 animate-pulse rounded-lg bg-[#ded5ca]/65 motion-reduce:animate-none" />}
      <Image
        key={bypass ? 'direct' : 'optimized'}
        src={imageUrl}
        alt={item.display_name}
        fill
        unoptimized={bypass}
        loading={isThumbnail ? 'lazy' : 'eager'}
        sizes={isThumbnail ? '160px' : '(min-width: 1024px) 16rem, (min-width: 640px) 28vw, 42vw'}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false)
          if (!bypass) setDirect(true)
          else setFailedUrl(imageUrl)
        }}
        className="object-contain"
      />
    </div>
  )
}

export default function FlatLay({
  items,
  variant,
  calibration = false,
}: {
  items: WardrobeItem[]
  editorial?: boolean
  variant?: OutfitCanvasVariant
  calibration?: boolean
}) {
  const isThumbnail = variant === 'thumbnail'
  const isOnePiece = items.some((item) => item.layer_role === 'one_piece')
  const hasOuterwear = items.some((item) => item.layer_role === 'outerwear')
  const hasAccessory = items.some((item) => item.layer_role === 'accessory')
  const isMinimalOnePiece = isOnePiece && !hasOuterwear && !hasAccessory
  const itemCount = Math.min(5, Math.max(2, items.length))
  const thumbnailRatio = 4 / 5

  const mobileRatio = isThumbnail
    ? thumbnailRatio
    : calibration
      ? isOnePiece
        ? 4 / 5
        : hasOuterwear
          ? 4 / 5
          : 1
      : itemCount === 2
        ? 1
        : itemCount === 3
          ? 6 / 5
          : 4 / 3

  const desktopRatio = isThumbnail
    ? thumbnailRatio
    : calibration
      ? mobileRatio
      : itemCount <= 3
        ? 16 / 9
        : 5 / 3

  const mobile = composeOutfit(items, mobileRatio, { calibration })
  const desktopById = isThumbnail || calibration
    ? new Map(mobile.boxes.map((box) => [box.itemId, box]))
    : new Map(composeOutfit(items, desktopRatio).boxes.map((box) => [box.itemId, box]))

  const stageClass = isThumbnail
    ? 'aspect-4/5 size-full max-h-full max-w-full rounded-2xl'
    : calibration
      ? isMinimalOnePiece
        ? 'max-w-[21rem] sm:max-w-[23rem] aspect-[4/5] rounded-[2rem]'
        : isOnePiece
          ? 'max-w-[24rem] sm:max-w-[26rem] aspect-[4/5] rounded-[2rem]'
          : hasOuterwear
            ? 'max-w-[25rem] sm:max-w-[27rem] aspect-[4/5] rounded-[2rem]'
            : 'max-w-[24rem] sm:max-w-[26rem] aspect-square rounded-[2rem]'
      : itemCount === 2
        ? 'max-w-[40rem] aspect-square sm:aspect-video rounded-[2rem]'
        : itemCount === 3
          ? 'max-w-[42rem] aspect-[6/5] sm:aspect-video rounded-[2rem]'
          : 'max-w-[44rem] aspect-[4/3] sm:aspect-[5/3] rounded-[2rem]'

  if (items.length === 0) {
    return (
      <div
        role="img"
        aria-label="No garments in outfit"
        data-image-state="empty"
        className={`relative mx-auto flex size-full items-center justify-center overflow-hidden rounded-2xl ${
          isThumbnail ? 'bg-transparent' : 'bg-[#ebe3d8]'
        } text-[#7a6f62] ${isThumbnail ? 'aspect-4/5' : 'aspect-square'}`}
      >
        <ImageOff aria-hidden="true" className={isThumbnail ? 'size-4 opacity-60' : 'size-6 opacity-60'} strokeWidth={1.4} />
      </div>
    )
  }

  const itemById = new Map(items.map((item) => [item.id, item]))
  return (
    <div
      aria-label="Outfit pieces"
      data-layout={mobile.family.startsWith('onepiece') ? 'one-piece' : 'separates'}
      data-preset={mobile.family}
      data-density={itemCount <= 3 ? 'compact' : 'full'}
      className={`relative mx-auto w-full overflow-hidden ${
        isThumbnail ? 'bg-transparent' : 'bg-[#ebe3d8]'
      } transition-colors ${stageClass}`}
    >
      {mobile.boxes.map((box) => {
        const item = itemById.get(box.itemId)!
        const desktop = desktopById.get(box.itemId) ?? box
        const style = {
          '--flatlay-x': `${box.x}%`,
          '--flatlay-y': `${box.y}%`,
          '--flatlay-width': `${box.width}%`,
          '--flatlay-height': `${box.height}%`,
          '--flatlay-x-desktop': `${desktop.x}%`,
          '--flatlay-y-desktop': `${desktop.y}%`,
          '--flatlay-width-desktop': `${desktop.width}%`,
          '--flatlay-height-desktop': `${desktop.height}%`,
          position: 'absolute', zIndex: box.zIndex,
        } as CSSProperties
        return (
          <div
            key={`${item.id}:${item.image_url ?? 'missing'}`}
            data-slot={box.slot}
            data-role={item.layer_role}
            className={isThumbnail ? styles.mobileSlot : styles.responsiveSlot}
            style={style}
          >
            <FlatLayGarment item={item} isThumbnail={isThumbnail} calibration={calibration} />
          </div>
        )
      })}
    </div>
  )
}
