import { useState } from "react";
import { CheckCircle2, MessageSquare, ZoomIn } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import LVLogo from "@/components/LVLogo";
import type { ClientPhoto } from "@/hooks/usePhotoSessions";

/** Further tries for a photo that fails to load, before it shows its file name. */
const IMAGE_RETRIES = 2;

interface ClientPhotoCardProps {
  photo: ClientPhoto;
  onToggle: (photo: ClientPhoto) => void;
  onViewPhoto: (photo: ClientPhoto) => void;  // opens lightbox
  onComment: (photo: ClientPhoto) => void;
  disabled: boolean;   // selection is confirmed or waiting for the next round
  signedUrl: string | null;
  commentCount: number;
  protectImages?: boolean; // block right-click / long-press save until editing is done
}

export default function ClientPhotoCard({
  photo,
  onToggle,
  onViewPhoto,
  onComment,
  disabled,
  signedUrl,
  commentCount,
  protectImages = false,
}: ClientPhotoCardProps) {
  const isSelected = photo.status !== "not_selected";
  const [imgLoaded, setImgLoaded] = useState(false);
  // Failed tries count against one link: a renewed link starts again. One
  // failure used to leave the photo as its file name until a reload.
  const [failure, setFailure] = useState<{ url: string; tries: number } | null>(null);
  const tries = signedUrl && failure?.url === signedUrl ? failure.tries : 0;
  const imgError = tries > IMAGE_RETRIES;
  const handleImageError = () => {
    if (!signedUrl) return;
    const next = { url: signedUrl, tries: tries + 1 };
    if (next.tries > IMAGE_RETRIES) setFailure(next);
    else window.setTimeout(() => setFailure(next), 1500 * next.tries);
  };

  return (
    <div
      className={`
        relative rounded-xl overflow-hidden aspect-square border-2 transition-all duration-150 group
        ${isSelected
          ? "border-primary shadow-lg shadow-primary/30"
          : disabled
          ? "border-border opacity-50"
          : "border-transparent hover:border-primary/30"
        }
      `}
    >
      {/* Image — click opens lightbox */}
      <div
        className={`absolute inset-0 cursor-pointer ${disabled && !isSelected ? "cursor-not-allowed" : ""}`}
        onClick={() => onViewPhoto(photo)}
      >
        {(!signedUrl || !imgLoaded) && !imgError && (
          <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
            <Skeleton className="absolute inset-0 rounded-none" />
            <LVLogo size={36} className="relative animate-pulse" />
          </div>
        )}
        {!signedUrl ? null : !imgError ? (
          <>
            <img
              key={`${signedUrl}#${tries}`}
              src={signedUrl}
              alt={photo.file_name}
              loading="lazy"
              decoding="async"
              className={`w-full h-full object-cover transition-opacity duration-300 ${imgLoaded ? "opacity-100" : "opacity-0"}`}
              draggable={false}
              onLoad={() => setImgLoaded(true)}
              onError={handleImageError}
              onContextMenu={(e) => { if (protectImages) e.preventDefault(); }}
              style={protectImages ? {
                WebkitTouchCallout: "none",
                WebkitUserSelect: "none",
                userSelect: "none",
                WebkitUserDrag: "none",
              } as React.CSSProperties : undefined}
            />
            {/* Transparent overlay blocks long-press save on mobile */}
            {protectImages && (
              <div
                className="absolute inset-0"
                onContextMenu={(e) => e.preventDefault()}
                style={{ WebkitTouchCallout: "none" } as React.CSSProperties}
              />
            )}
          </>
        ) : (
          <div className="w-full h-full bg-muted flex items-center justify-center text-xs text-muted-foreground p-2 text-center">
            {photo.file_name}
          </div>
        )}
      </div>

      {/* Selected overlay — strong tint + checkmark so it's unmistakable */}
      {isSelected && (
        <div className="absolute inset-0 bg-primary/20 pointer-events-none" />
      )}

      {/* ── Top-right action buttons (always visible on mobile, hover on desktop) ── */}
      <div className="absolute top-1.5 right-1.5 flex gap-1 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
        {/* Zoom / view button */}
        <button
          onClick={(e) => { e.stopPropagation(); onViewPhoto(photo); }}
          className="bg-black/50 hover:bg-black/70 rounded-full p-1.5 backdrop-blur-sm transition-colors"
          aria-label="View full size"
        >
          <ZoomIn size={13} className="text-white" />
        </button>

        {/* Comment button */}
        <button
          onClick={(e) => { e.stopPropagation(); onComment(photo); }}
          className="relative bg-black/50 hover:bg-black/70 rounded-full p-1.5 backdrop-blur-sm transition-colors"
          aria-label={commentCount > 0 ? `${commentCount} comments` : "Add comment"}
        >
          <MessageSquare size={13} className="text-white" />
          {commentCount > 0 && (
            <span className="absolute -top-1 -right-1 bg-primary text-primary-foreground text-[9px] font-bold rounded-full min-w-[14px] h-[14px] flex items-center justify-center px-0.5 leading-none">
              {commentCount > 9 ? "9+" : commentCount}
            </span>
          )}
        </button>
      </div>

      {/* ── Bottom bar — select toggle + labels ── */}
      <div className="absolute bottom-0 left-0 right-0">
        {isSelected ? (
          // Selected state — always visible, clear CTA to deselect
          <button
            disabled={disabled}
            onClick={(e) => { e.stopPropagation(); onToggle(photo); }}
            className="w-full flex items-center justify-center gap-1.5 bg-primary py-1.5 text-primary-foreground text-xs font-semibold transition-colors hover:bg-primary/90"
          >
            <CheckCircle2 size={13} />
            {disabled ? "Selected" : "Selected — tap to remove"}
          </button>
        ) : disabled ? (
          // Selection is read-only — the package size never blocks extra picks
          <div className="w-full flex items-center justify-center bg-black/60 py-1.5">
            <span className="text-white/50 text-xs">Selection locked</span>
          </div>
        ) : (
          // Available — show on hover (desktop) always on mobile
          <button
            disabled={disabled}
            onClick={(e) => { e.stopPropagation(); onToggle(photo); }}
            className="w-full flex items-center justify-center gap-1 bg-black/50 py-1.5 text-white text-xs font-medium sm:opacity-0 sm:group-hover:opacity-100 transition-opacity hover:bg-black/70 backdrop-blur-sm"
          >
            Tap to select
          </button>
        )}
      </div>
    </div>
  );
}
