import React, { useState, useEffect, useRef, useCallback, useMemo } from "react"
import type { MediaItem } from "../../../shared/types/media"
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"
import { VideoPlayer, type VideoPlayerRef } from "./VideoPlayer"
import { Button } from "@/components/ui/button"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useMediaStore } from "../../stores/media-store"
import { useUIStore } from "../../stores/ui-store"
import { MediaPreviewHeader } from "./preview/MediaPreviewHeader"
import { MediaPropertiesPanel } from "./preview/MediaPropertiesPanel"
import { ZoomControls } from "./preview/ZoomControls"
import { ImagePreviewViewport } from "./preview/ImagePreviewViewport"
import { preloadAdjacentMedia } from "../../lib/media-preloader"

export interface MediaPreviewProps {
  item: MediaItem | null
  onClose: () => void
  items?: MediaItem[]
  onItemChange?: (item: MediaItem) => void
  autoPlay?: boolean
  /** Video position (seconds) to continue from; applies only to the item the preview opened on */
  startTime?: number
  /** Called on close with the video's position and play state, so the opener can continue from it */
  onVideoHandback?: (handback: { mediaId: string; time: number; playing: boolean }) => void
}

export const MediaPreview: React.FC<MediaPreviewProps> = React.memo(({
  item: propItem,
  onClose,
  items,
  onItemChange,
  autoPlay = false,
  startTime,
  onVideoHandback,
}) => {
  // 1. State
  const showMetaPanel = useUIStore((s) => s.previewMetaPanelOpen)
  const toggleMetaPanel = useUIStore((s) => s.togglePreviewMetaPanel)
  const enableAnimations = useUIStore((s) => s.previewTransitionAnimation)
  const toggleAnimations = useUIStore((s) => s.togglePreviewTransitionAnimation)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showControls, setShowControls] = useState(true)
  const [navigatedItem, setNavigatedItem] = useState<MediaItem | null>(null)
  const [prevPropId, setPrevPropId] = useState<string | undefined>(propItem?.id)
  const [slideDirection, setSlideDirection] = useState<"left" | "right" | null>(null)
  const [overrideRotation, setOverrideRotation] = useState<{
    id: string
    rotation: number
  } | null>(null)

  const isOpen = propItem !== null
  const [activeAutoPlay, setActiveAutoPlay] = useState(autoPlay)
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen)
  const [prevAutoPlayProp, setPrevAutoPlayProp] = useState(autoPlay)
  const isInitialOpenRef = useRef(true)

  // Sync autoPlay state when preview opens or autoPlay prop changes externally
  if (isOpen !== prevIsOpen || autoPlay !== prevAutoPlayProp) {
    setPrevIsOpen(isOpen)
    setPrevAutoPlayProp(autoPlay)
    if (isOpen && !prevIsOpen) {
      setActiveAutoPlay(autoPlay)
    } else if (isOpen && autoPlay !== prevAutoPlayProp) {
      setActiveAutoPlay(autoPlay)
    } else if (!isOpen) {
      setActiveAutoPlay(false)
    }
  }

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        isInitialOpenRef.current = false
      }, 250)
      return () => clearTimeout(timer)
    } else {
      isInitialOpenRef.current = true
      setSlideDirection(null)
    }
  }, [isOpen])

  // Sync internal navigated item when parent changes propItem
  if (propItem?.id !== prevPropId) {
    setPrevPropId(propItem?.id)
    setNavigatedItem(null)
  }

  const currentItem = propItem ? (navigatedItem ?? propItem) : null
  const [lastActiveItem, setLastActiveItem] = useState<MediaItem | null>(currentItem)

  if (currentItem && currentItem !== lastActiveItem) {
    setLastActiveItem(currentItem)
  }

  const item = currentItem ?? lastActiveItem
  const isVideo = item?.mediaType === "video"
  const rotation =
    overrideRotation && item && overrideRotation.id === item.id
      ? overrideRotation.rotation
      : (item?.orientation ?? 0)

  // 2. Refs
  const previewRef = useRef<HTMLDivElement>(null)
  const videoPlayerRef = useRef<VideoPlayerRef | null>(null)
  const transformElRef = useRef<HTMLDivElement>(null)
  const scaleRef = useRef(1)
  const positionRef = useRef({ x: 0, y: 0 })
  const isPanningRef = useRef(false)
  const panStartRef = useRef({ x: 0, y: 0 })
  const scaleListenersRef = useRef<Set<(scale: number) => void>>(new Set())
  const controlsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 3. Zoom & Pan Transform Logic (Direct DOM updates)
  const registerScaleListener = useCallback((listener: (scale: number) => void) => {
    scaleListenersRef.current.add(listener)
    listener(scaleRef.current)
    return () => {
      scaleListenersRef.current.delete(listener)
    }
  }, [])

  const updateTransform = useCallback((animated = false) => {
    const el = transformElRef.current
    const previewEl = previewRef.current
    if (!el) return
    const s = scaleRef.current
    const pos = positionRef.current
    const panning = isPanningRef.current
    const cursorStyle = s > 1 ? (panning ? "grabbing" : "grab") : ""

    if (s > 1) {
      el.style.transform = `translate(${pos.x}px, ${pos.y}px) scale(${s})`
      el.style.transitionDuration = panning || !animated ? "0s" : "0.15s"
      el.style.cursor = cursorStyle
    } else {
      el.style.transform = ""
      el.style.transitionDuration = animated ? "0.15s" : "0s"
      el.style.cursor = ""
    }

    if (previewEl && !isVideo) {
      previewEl.style.cursor = cursorStyle
    }
  }, [isVideo])

const MIN_SCALE = 1
const MAX_SCALE = 6

  const setScaleValue = useCallback(
    (newScale: number, animated = true) => {
      scaleRef.current = newScale
      if (newScale === 1) {
        positionRef.current = { x: 0, y: 0 }
      }
      updateTransform(animated)
      scaleListenersRef.current.forEach((fn) => fn(newScale))
    },
    [updateTransform]
  )

  const handleZoomIn = useCallback(() => {
    setScaleValue(Math.min(scaleRef.current + 0.5, MAX_SCALE), true)
  }, [setScaleValue])

  const handleZoomOut = useCallback(() => {
    setScaleValue(Math.max(scaleRef.current - 0.5, MIN_SCALE), true)
  }, [setScaleValue])

  const handleSetScale = useCallback(
    (newScale: number, animated = true) => {
      const clamped = Math.max(MIN_SCALE, Math.min(newScale, MAX_SCALE))
      setScaleValue(clamped, animated)
    },
    [setScaleValue]
  )

  const handleZoomReset = useCallback(() => {
    setScaleValue(1, true)
  }, [setScaleValue])

  // Reset zoom on item change
  useEffect(() => {
    scaleRef.current = 1
    positionRef.current = { x: 0, y: 0 }
    isPanningRef.current = false
    if (transformElRef.current) {
      transformElRef.current.style.transform = ""
      transformElRef.current.style.cursor = ""
    }
    if (previewRef.current) {
      previewRef.current.style.cursor = ""
    }
    scaleListenersRef.current.forEach((fn) => fn(1))
  }, [item?.id])

  // 4. Auto-hide controls in fullscreen
  const resetControlsTimeout = useCallback(() => {
    setShowControls(true)
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current)

    // A fullscreen video player hides its own controls; only the preview's own fullscreen hides these
    if (isFullscreen && document.fullscreenElement === previewRef.current) {
      controlsTimeoutRef.current = setTimeout(() => {
        setShowControls(false)
      }, 2000)
    }
  }, [isFullscreen])

  useEffect(() => {
    resetControlsTimeout()
    return () => {
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current)
    }
  }, [isFullscreen, resetControlsTimeout])

  // Sync fullscreenchange
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement !== null)
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange)
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange)
    }
  }, [])

  // 5. Rotation Logic
  const handleRotate = useCallback(
    (newRot: number) => {
      if (!item) return
      const norm = ((newRot % 360) + 360) % 360
      setOverrideRotation({ id: item.id, rotation: newRot })
      useMediaStore.getState().updateItemOrientation(item.id, norm)
    },
    [item]
  )

  const handleRotateLeft = useCallback(() => {
    handleRotate(rotation - 90)
  }, [rotation, handleRotate])

  const handleRotateRight = useCallback(() => {
    handleRotate(rotation + 90)
  }, [rotation, handleRotate])

  const handleRotateReset = useCallback(() => {
    const nearestZero = Math.round(rotation / 360) * 360
    handleRotate(nearestZero)
  }, [rotation, handleRotate])

  // 6. Navigation
  const currentIndex = useMemo(() => {
    return items && item ? items.findIndex((i) => i.id === item.id) : -1
  }, [items, item])
  const hasPrevious = currentIndex > 0
  const hasNext = items && currentIndex >= 0 ? currentIndex < items.length - 1 : false

  // Preload and off-thread decode adjacent images (1 behind, 2 ahead) for instant 0ms transitions.
  // Neighbours are full-resolution decodes, so start them once the browser is idle rather than
  // competing with the dialog's open/slide animation and the current item's first paint.
  useEffect(() => {
    if (!items || currentIndex < 0) return
    const handle = requestIdleCallback(() => preloadAdjacentMedia(items, currentIndex), {
      timeout: 500,
    })
    return () => cancelIdleCallback(handle)
  }, [items, currentIndex])

  const handlePrevious = useCallback(() => {
    if (items && hasPrevious && currentIndex > 0) {
      const prevItem = items[currentIndex - 1]
      setSlideDirection("left")
      setNavigatedItem(prevItem)
      onItemChange?.(prevItem)
    }
  }, [items, hasPrevious, currentIndex, onItemChange])

  const handleNext = useCallback(() => {
    if (items && hasNext && currentIndex >= 0 && currentIndex < items.length - 1) {
      const nextItem = items[currentIndex + 1]
      setSlideDirection("right")
      setNavigatedItem(nextItem)
      onItemChange?.(nextItem)
    }
  }, [items, hasNext, currentIndex, onItemChange])

  const toggleFullscreen = useCallback(async () => {
    if (isVideo && videoPlayerRef.current) {
      await videoPlayerRef.current.requestFullscreen()
      return
    }

    if (!previewRef.current) return
    try {
      if (!document.fullscreenElement) {
        await previewRef.current.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch (err) {
      console.error("Error toggling fullscreen:", err)
    }
  }, [isVideo])

  const handleClose = useCallback(() => {
    if (isVideo && item && onVideoHandback) {
      const player = videoPlayerRef.current
      onVideoHandback({
        mediaId: item.id,
        time: player?.getCurrentTime?.() ?? 0,
        playing: activeAutoPlay,
      })
      player?.pause?.()
    }
    onClose()
  }, [isVideo, item, onVideoHandback, activeAutoPlay, onClose])

  // 7. Stable Keyboard Shortcut Listener via Ref (updated synchronously during render)
  const navActionsRef = useRef({
    item,
    items,
    onClose: handleClose,
    hasPrevious,
    hasNext,
    handlePrevious,
    handleNext,
    toggleFullscreen,
    handleRotateLeft,
    handleRotateRight,
    toggleMetaPanel,
    toggleAnimations,
  })

  navActionsRef.current = {
    item,
    items,
    onClose: handleClose,
    hasPrevious,
    hasNext,
    handlePrevious,
    handleNext,
    toggleFullscreen,
    handleRotateLeft,
    handleRotateRight,
    toggleMetaPanel,
    toggleAnimations,
  }

  useEffect(() => {
    if (!propItem) return

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.isContentEditable)
      ) {
        return
      }

      const key = e.key.toLowerCase()
      const actions = navActionsRef.current

      if (!actions.item) return

      // A focused video player owns the arrow keys (seek / volume); everything else still works here
      const isVideoPlayerFocused = Boolean(document.activeElement?.closest(".group\\/video"))

      // Close preview: Q, Z, or Escape (Escape is left to the browser while something is fullscreen)
      if ((e.key === "Escape" && !document.fullscreenElement) || key === "q" || key === "z") {
        e.preventDefault()
        actions.onClose()
        return
      }

      // Toggle properties info: I
      if (key === "i") {
        e.preventDefault()
        actions.toggleMetaPanel()
        return
      }

      // Toggle transition animation / compare mode: T
      if (key === "t") {
        e.preventDefault()
        actions.toggleAnimations()
        return
      }

      const isVideoItem = actions.item.mediaType === "video"

      // Toggle fullscreen: F (delegated to VideoPlayer for videos)
      if (key === "f" && !isVideoItem) {
        e.preventDefault()
        void actions.toggleFullscreen()
        return
      }

      // Rotation shortcuts: R = right 90°, Shift + R = left 90° (delegated to VideoPlayer for videos)
      if (!isVideoItem && key === "r" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        if (e.shiftKey) actions.handleRotateLeft()
        else actions.handleRotateRight()
        return
      }

      // Navigation: Left / Right arrows (for images) or A / D
      if (actions.items) {
        const isVideoItem = actions.item.mediaType === "video"
        const arrowsNavigate = !isVideoItem || !isVideoPlayerFocused
        const isPrev = key === "a" || (arrowsNavigate && e.key === "ArrowLeft")
        const isNext = key === "d" || (arrowsNavigate && e.key === "ArrowRight")

        if (isPrev) {
          if (actions.hasPrevious) {
            e.preventDefault()
            actions.handlePrevious()
          }
        } else if (isNext) {
          if (actions.hasNext) {
            e.preventDefault()
            actions.handleNext()
          }
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [propItem])

  // 8. Pointer & Wheel Handlers for Zoom / Pan
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      if (isVideo) return

      const target = e.target as HTMLElement
      if (
        target.closest("button") ||
        target.closest("input") ||
        target.closest(".slider") ||
        target.closest('[role="slider"]') ||
        target.closest('[data-slot="slider"]') ||
        target.closest('[data-slot="popover"]') ||
        target.closest('[data-slot="dialog"]')
      ) {
        return
      }

      const zoomStep = 0.1
      let newScale = scaleRef.current + (e.deltaY < 0 ? zoomStep : -zoomStep)
      newScale = Math.round(newScale * 10) / 10
      newScale = Math.max(MIN_SCALE, Math.min(newScale, MAX_SCALE))
      setScaleValue(newScale, true)
    },
    [isVideo, setScaleValue]
  )

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isVideo) return

      const target = e.target as HTMLElement
      if (
        target.closest("button") ||
        target.closest(".slider") ||
        target.closest('[role="slider"]') ||
        target.closest('[data-slot="slider"]') ||
        target.closest('[data-slot="popover"]') ||
        target.closest('[data-slot="popover-content"]') ||
        target.closest('[data-slot="dialog"]')
      ) {
        return
      }

      if (scaleRef.current <= 1) return
      e.preventDefault()
      isPanningRef.current = true
      panStartRef.current = {
        x: e.clientX - positionRef.current.x,
        y: e.clientY - positionRef.current.y,
      }
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Ignore pointer capture error
      }
      updateTransform(false)
    },
    [isVideo, updateTransform]
  )

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isVideo || !isPanningRef.current) return
      positionRef.current = {
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y,
      }
      updateTransform(false)
    },
    [isVideo, updateTransform]
  )

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isVideo) return
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId)
        } catch {
          // Ignore pointer capture release error
        }
      }
      if (!isPanningRef.current) return
      isPanningRef.current = false
      updateTransform(false)
    },
    [isVideo, updateTransform]
  )

  // Pause video on close or unmount
  useEffect(() => {
    const player = videoPlayerRef.current
    if (!propItem) {
      try {
        if (player && typeof player.pause === "function") {
          player.pause()
        }
      } catch {
        // Ignore pause error
      }
    }
    return () => {
      try {
        if (player && typeof player.pause === "function") {
          player.pause()
        }
      } catch {
        // Ignore pause error during unmount
      }
    }
  }, [propItem])

  const handlePlayStateChange = useCallback((playing: boolean) => {
    setActiveAutoPlay(playing)
  }, [])

  if (!item) return null

  const safeSrc = `media:///${item.path.replace(/\\/g, "/")}`

  return (
    <Dialog
      open={propItem !== null}
      onOpenChange={(open: boolean) => !open && handleClose()}
    >
      <DialogContent
        width="full"
        height="full"
        showCloseButton={false}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="flex h-[90vh] w-[94vw] max-w-7xl flex-col gap-0 overflow-hidden border-border bg-card p-0 font-sans text-foreground"
      >
        <div className="relative flex h-full w-full flex-col overflow-hidden bg-card text-foreground">
          {/* Modal Header */}
          <MediaPreviewHeader
            name={item.name}
            path={item.path}
            isFullscreen={isFullscreen}
            showMetaPanel={showMetaPanel}
            isVideo={isVideo}
            hasMultipleItems={Boolean(items && items.length > 1)}
            enableAnimations={enableAnimations}
            toggleFullscreen={toggleFullscreen}
            toggleMetaPanel={toggleMetaPanel}
            toggleAnimations={toggleAnimations}
            onClose={handleClose}
          />

          {/* Modal Main Content Workspace */}
          <div className="relative flex min-h-0 flex-1">
            {/* Main Media Preview Area */}
            <div
              ref={previewRef}
              className="relative flex h-full flex-1 items-center justify-center overflow-hidden bg-black p-4 select-none"
              onWheel={(e) => {
                handleWheel(e)
                resetControlsTimeout()
              }}
              onPointerDown={(e) => {
                handlePointerDown(e)
                resetControlsTimeout()
              }}
              onPointerMove={(e) => {
                handlePointerMove(e)
                resetControlsTimeout()
              }}
              onPointerUp={(e) => {
                handlePointerUp(e)
                resetControlsTimeout()
              }}
              onPointerCancel={handlePointerUp}
              onLostPointerCapture={handlePointerUp}
            >
              <div
                key={item.id}
                className={`relative flex h-full w-full max-h-full max-w-full items-center justify-center overflow-hidden ${
                  enableAnimations && !isInitialOpenRef.current
                    ? slideDirection === "right"
                      ? "animate-in fade-in-0 slide-in-from-right-8 duration-150 ease-out"
                      : slideDirection === "left"
                        ? "animate-in fade-in-0 slide-in-from-left-8 duration-150 ease-out"
                        : "animate-in fade-in-0 duration-150"
                    : ""
                }`}
              >
                {isVideo ? (
                  <div className="flex h-full w-full max-h-full max-w-full items-center justify-center overflow-hidden">
                    <VideoPlayer
                      ref={videoPlayerRef}
                      transformRef={transformElRef}
                      src={safeSrc}
                      mediaId={item.id}
                      rotation={rotation}
                      poster={
                        item.thumbnailPath
                          ? `media:///${item.thumbnailPath.replace(/\\/g, "/")}`
                          : undefined
                      }
                      className="h-full w-full"
                      hideFullscreen={false}
                      autoPlay={activeAutoPlay}
                      startTime={item.id === propItem?.id ? startTime : undefined}
                      onPlayStateChange={handlePlayStateChange}
                      onZoomIn={handleZoomIn}
                      onZoomOut={handleZoomOut}
                      onZoomReset={handleZoomReset}
                      onSetScale={handleSetScale}
                      onRotateLeft={handleRotateLeft}
                      onRotateRight={handleRotateRight}
                      onRotateReset={handleRotateReset}
                      registerScaleListener={registerScaleListener}
                    />
                  </div>
                ) : (
                  <ImagePreviewViewport
                    src={safeSrc}
                    thumbnailSrc={
                      item.thumbnailPath
                        ? `media:///${item.thumbnailPath.replace(/\\/g, "/")}`
                        : undefined
                    }
                    alt={item.name}
                    rotation={rotation}
                    itemWidth={item.width}
                    itemHeight={item.height}
                    transformRef={transformElRef}
                  />
                )}
              </div>

              {/* Controls Toolbar (Zoom + Rotation) */}
              {(!isVideo || !isFullscreen) && (
                <ZoomControls
                  isFullscreen={isFullscreen}
                  showControls={showControls}
                  toggleFullscreen={toggleFullscreen}
                  onZoomIn={handleZoomIn}
                  onZoomOut={handleZoomOut}
                  onZoomReset={handleZoomReset}
                  onSetScale={handleSetScale}
                  onRotateLeft={handleRotateLeft}
                  onRotateRight={handleRotateRight}
                  rotation={rotation}
                  onRotateReset={handleRotateReset}
                  registerScaleListener={registerScaleListener}
                />
              )}

              {/* Previous Button */}
              {items && hasPrevious && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`absolute top-1/2 left-4 z-30 h-10 w-10 rounded-full border border-white/10 bg-black/40 text-white hover:bg-black/60 cursor-pointer ${!isFullscreen || showControls ? "opacity-100" : "pointer-events-none opacity-0"}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        handlePrevious()
                      }}
                    >
                      <ChevronLeft className="h-6 w-6" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right">Previous File (Left Arrow / A)</TooltipContent>
                </Tooltip>
              )}

              {/* Next Button */}
              {items && hasNext && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`absolute top-1/2 right-4 z-30 h-10 w-10 rounded-full border border-white/10 bg-black/40 text-white hover:bg-black/60 cursor-pointer ${!isFullscreen || showControls ? "opacity-100" : "pointer-events-none opacity-0"}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleNext()
                      }}
                    >
                      <ChevronRight className="h-6 w-6" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="left">Next File (Right Arrow / D)</TooltipContent>
                </Tooltip>
              )}
            </div>

            {/* Properties Details Side Panel */}
            {showMetaPanel && <MediaPropertiesPanel item={item} />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
})

MediaPreview.displayName = "MediaPreview"

