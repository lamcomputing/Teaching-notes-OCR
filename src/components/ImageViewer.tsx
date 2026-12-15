import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  ImageOff,
  Maximize2,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { TranscriptionDiffSegment } from '../lib/types';

interface ImageViewerProps {
  imageUrl: string;
  filename: string;
  pass1Text: string;
  pass2Text: string;
  diffs: TranscriptionDiffSegment[];
}

export function ImageViewer({
  imageUrl,
  filename,
  pass1Text,
  pass2Text,
  diffs,
}: ImageViewerProps) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, origX: 0, origY: 0 });

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setImgError(false);
  }, [imageUrl]);

  const handleZoomIn = () => setZoom((z) => Math.min(4, Math.round((z + 0.25) * 100) / 100));
  const handleZoomOut = () => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100));
  const handleRotateLeft = () => setRotation((r) => (r - 90 + 360) % 360);
  const handleRotateRight = () => setRotation((r) => (r + 90) % 360);
  const handleReset = () => {
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  };

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (e) => {
    if (e.ctrlKey || e.metaKey || zoom > 1) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      setZoom((z) => Math.max(0.5, Math.min(4, Math.round((z + delta) * 100) / 100)));
    }
  };

  const handlePointerDown: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if (e.button !== 0) return;
    setDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, origX: offset.x, origY: offset.y };
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if (!dragging) return;
    setOffset({
      x: dragStartRef.current.origX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.origY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handlePointerUp: React.PointerEventHandler<HTMLDivElement> = () => {
    setDragging(false);
  };

  const mismatchCount = diffs.filter((d) => d.type === 'mismatch').length;

  return (
    <div className="flex flex-col h-full bg-slate-900 text-slate-100 rounded-lg overflow-hidden border border-slate-800">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-950 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label="Thu nhỏ ảnh"
            title="Thu nhỏ"
            className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="font-mono tabular-nums text-xs text-slate-300 w-12 text-center select-none">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="Phóng to ảnh"
            title="Phóng to"
            className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <div className="w-px h-4 bg-slate-800 mx-1" aria-hidden="true" />
          <button
            type="button"
            onClick={handleRotateLeft}
            aria-label="Xoay trái 90 độ"
            title="Xoay trái 90°"
            className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleRotateRight}
            aria-label="Xoay phải 90 độ"
            title="Xoay phải 90°"
            className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <RotateCw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            aria-label="Đặt lại khung ảnh"
            title="Vừa khung"
            className="px-2 py-1 text-xs font-medium rounded text-slate-300 hover:text-white hover:bg-slate-800 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Vừa khung
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowTranscript((v) => !v)}
          aria-expanded={showTranscript}
          className={`px-2.5 py-1 text-xs font-medium rounded transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            showTranscript
              ? 'bg-blue-600 text-white'
              : 'text-slate-300 hover:text-white hover:bg-slate-800'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          Bản chép gốc{mismatchCount > 0 ? ` (${mismatchCount} khác biệt)` : ''}
        </button>
      </div>

      {/* Image Canvas */}
      <div
        className={`relative flex-1 overflow-hidden flex items-center justify-center select-none ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {imgError ? (
          <div className="flex flex-col items-center justify-center text-center p-6 text-slate-400">
            <ImageOff className="w-10 h-10 mb-2 text-slate-500" />
            <p className="text-sm font-medium text-slate-300">Không thể hiển thị ảnh gốc</p>
            <p className="text-xs text-slate-500 mt-1">{filename}</p>
          </div>
        ) : (
          <img
            src={imageUrl}
            alt={`Ảnh báo giảng gốc: ${filename}`}
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setImgError(true)}
            style={{
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
              transition: dragging ? 'none' : 'transform 140ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
            className="max-h-full max-w-full object-contain pointer-events-none"
          />
        )}
      </div>

      {/* Verbatim Pass 1 / Pass 2 Drawer */}
      {showTranscript && (
        <div className="max-h-60 overflow-y-auto bg-slate-950 border-t border-slate-800 p-3 text-xs space-y-2.5 shrink-0">
          <div className="flex items-center justify-between text-slate-400">
            <span className="font-semibold text-slate-200">
              Bản chép nguyên văn (chưa chỉnh sửa)
            </span>
            <span className="font-mono">
              {pass2Text ? '2 lần đọc độc lập' : '1 lần đọc'}
            </span>
          </div>

          {mismatchCount > 0 ? (
            <div className="space-y-1.5">
              <p className="text-amber-300">
                Phát hiện {mismatchCount} đoạn khác nhau giữa lần đọc 1 và lần đọc 2:
              </p>
              <div className="leading-relaxed bg-slate-900 p-2.5 rounded border border-slate-800 font-mono text-[11px] text-slate-200 whitespace-pre-wrap">
                {diffs.map((seg, i) =>
                  seg.type === 'equal' ? (
                    <span key={i}>{seg.pass1} </span>
                  ) : (
                    <span
                      key={i}
                      className="inline-block bg-amber-900/60 border border-amber-500/60 text-amber-200 px-1 rounded mx-0.5"
                    >
                      L1: {seg.pass1 || '∅'} | L2: {seg.pass2 || '∅'}
                    </span>
                  )
                )}
              </div>
            </div>
          ) : (
            <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-300 bg-slate-900 p-2.5 rounded border border-slate-800">
              {pass1Text || '(Chưa có bản chép nguyên văn)'}
            </pre>
          )}
        </div>
      )}

      {/* Subtle hint footer */}
      <div className="px-3 py-1.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400 shrink-0">
        <span className="truncate">{filename}</span>
        <span className="whitespace-nowrap shrink-0">Kéo để di chuyển · Cuộn để phóng to</span>
      </div>
    </div>
  );
}
