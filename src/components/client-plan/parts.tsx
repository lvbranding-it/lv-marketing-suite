import { useState } from "react";
import { BadgeCheck, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, Clapperboard, ExternalLink, Image, Images, Type } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { NETWORK_ICON } from "@/components/social/planner/networks";
import { mergedTexts } from "@/lib/client-plan/view";
import { dayName, listNames, timeName, type Words } from "@/lib/client-plan/words";
import { cn } from "@/lib/utils";
import type { ClientLanguage, ClientMedia, ClientPost, ClientState } from "../../../supabase/functions/_shared/social-client.ts";
import { NETWORK_NAME, type PlanFormat } from "../../../supabase/functions/_shared/social-plan-rules.ts";

export interface ViewProps { language: ClientLanguage; words: Words; onOpen: (post: ClientPost) => void }
export const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const FORMAT_ICON: Record<PlanFormat, typeof Image> = { reel: Clapperboard, carousel: Images, image: Image, text: Type };

/** A picture, or a video's cover, or the video's first frame. */
export function Still({ imageUrl, videoUrl, format, className }: { imageUrl: string | null; videoUrl: string | null; format: PlanFormat; className?: string }) {
  const [broken, setBroken] = useState(false);
  const Icon = FORMAT_ICON[format];
  if (broken || (!imageUrl && !videoUrl)) return <span className={cn("grid place-items-center bg-muted text-muted-foreground/60", className)}><Icon aria-hidden className="h-5 w-5" /></span>;
  return imageUrl
    ? <img src={imageUrl} alt="" loading="lazy" className={cn("bg-muted object-cover", className)} onError={() => setBroken(true)} />
    // #t asks for the first frame; Safari shows nothing without it.
    : <video src={`${videoUrl}#t=0.1`} muted playsInline preload="metadata" className={cn("bg-muted object-cover", className)} onError={() => setBroken(true)} />;
}
export function PostStill({ post, className }: { post: ClientPost; className?: string }) {
  const [first] = post.media;
  return <Still format={post.format} className={className} imageUrl={first ? (first.type === "image" ? first.url : first.cover) : null} videoUrl={first?.type === "video" && !first.cover ? first.url : null} />;
}

const STATE: Record<ClientState, { icon: typeof Image; className: string }> = {
  published: { icon: CheckCircle2, className: "text-emerald-700" },
  scheduled: { icon: CalendarClock, className: "text-blue-700" },
  approved: { icon: BadgeCheck, className: "text-violet-700" },
};
export function StateMark({ state, words, short }: { state: ClientState; words: Words; short?: boolean }) {
  const { icon: Icon, className } = STATE[state];
  return <span title={short ? words.states[state] : undefined} className={cn("inline-flex shrink-0 items-center gap-1 text-xs font-medium", className)}><Icon aria-hidden className="h-3.5 w-3.5 shrink-0" /><span className={cn(short && "sr-only")}>{words.states[state]}</span></span>;
}
export function NetworkIcons({ post, words }: { post: ClientPost; words: Words }) {
  return (
    <span role="img" aria-label={listNames(post.networks.map((item) => NETWORK_NAME[item.network]), words)} className="inline-flex items-center gap-1.5 text-muted-foreground">
      {post.networks.map(({ network }) => { const Icon = NETWORK_ICON[network]; return <Icon key={network} aria-hidden className="h-3.5 w-3.5" />; })}
    </span>
  );
}

/** A post's copy, as it was written. */
export function PostTexts({ post, words }: { post: ClientPost; words: Words }) {
  if (!post.texts) return <p className="text-sm text-muted-foreground">{words.copyLater}</p>;
  const texts = mergedTexts(post.texts);
  if (!texts.length) return <p className="text-sm text-muted-foreground">{words.noText}</p>;
  return (
    <div className="space-y-6">
      {texts.map((item) => (
        <section key={item.networks.join()} className="space-y-1.5">
          <h4 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            {item.networks.map((network) => { const Icon = NETWORK_ICON[network]; return <Icon key={network} aria-hidden className="h-3.5 w-3.5" />; })}{listNames(item.networks.map((network) => NETWORK_NAME[network]), words)}
          </h4>
          {item.title && <p className="break-words font-semibold">{item.title}</p>}
          {item.text && <p className="max-w-[65ch] whitespace-pre-line break-words text-[15px] leading-relaxed">{item.text}</p>}
          {item.tags && <p className="break-words text-xs leading-5 text-muted-foreground">{words.tags}: {item.tags}</p>}
        </section>
      ))}
    </div>
  );
}

const step = cn("absolute top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-foreground shadow transition-transform active:scale-95", ring);
function Media({ media, words }: { media: ClientMedia[]; words: Words }) {
  const [at, setAt] = useState(0);
  const item = media[at];
  return (
    <div className="relative grid min-h-48 place-items-center bg-neutral-100 md:min-h-[28rem]">
      {item.type === "image"
        ? <img key={item.url} src={item.url} alt={media.length > 1 ? words.picture(at + 1, media.length) : ""} className="max-h-[60vh] w-full object-contain md:max-h-[80vh]" />
        : <video key={item.url} src={item.cover ? item.url : `${item.url}#t=0.1`} poster={item.cover ?? undefined} controls playsInline preload="metadata" className="max-h-[60vh] w-full object-contain md:max-h-[80vh]" />}
      {media.length > 1 && (
        <>
          <button type="button" aria-label={words.previous} className={cn(step, "left-3")} onClick={() => setAt((at + media.length - 1) % media.length)}><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" aria-label={words.next} className={cn(step, "right-3")} onClick={() => setAt((at + 1) % media.length)}><ChevronRight className="h-5 w-5" /></button>
          <span aria-hidden className="absolute bottom-3 rounded-full bg-black/60 px-2.5 py-1 text-xs tabular-nums text-white">{at + 1} / {media.length}</span>
        </>
      )}
    </div>
  );
}

/** A post on its own: its picture or video, when it goes out, and its copy. */
export function PostWindow({ post, language, words, onClose }: { post: ClientPost | null; language: ClientLanguage; words: Words; onClose: () => void }) {
  // What was open stays drawn while the window closes.
  const [last, setLast] = useState(post);
  if (post && post !== last) setLast(post);
  const shown = post ?? last;
  return (
    <Dialog open={post !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      {shown && (
        // The close button stays in place, and in sight over any picture.
        <DialogContent lang={language} className={cn("w-[calc(100%-1.5rem)] overflow-hidden rounded-xl p-0 [&>button]:right-3 [&>button]:top-3 [&>button]:rounded-full [&>button]:bg-white/90 [&>button]:p-2 [&>button]:opacity-100", shown.media.length ? "max-w-4xl" : "max-w-xl")}>
          <div className={cn("max-h-[92dvh] overflow-y-auto", shown.media.length > 0 && "md:grid md:grid-cols-2 md:overflow-hidden")}>
            {shown.media.length > 0 && <Media key={shown.id} media={shown.media} words={words} />}
            <div className="min-w-0 space-y-6 p-5 sm:p-6 md:max-h-[92dvh] md:overflow-y-auto">
              <header className="space-y-2 pr-8">
                <DialogDescription>{dayName(shown.day, language)}, {shown.at ? timeName(shown.at, language) : words.noTime}</DialogDescription>
                <DialogTitle className="text-balance text-xl leading-snug">{shown.title || words.formats[shown.format]}</DialogTitle>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><StateMark state={shown.state} words={words} /><span className="text-xs text-muted-foreground">{words.formats[shown.format]}</span><NetworkIcons post={shown} words={words} /></div>
              </header>
              <PostTexts post={shown} words={words} />
              {shown.networks.some((item) => item.link) && (
                <div className="flex flex-wrap gap-2 border-t pt-4">
                  {shown.networks.map(({ network, link }) => link && (
                    <a key={network} href={link} target="_blank" rel="noopener noreferrer" className={cn("inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted", ring)}>{words.seePostOn(NETWORK_NAME[network])}<ExternalLink aria-hidden className="h-3.5 w-3.5" /></a>
                  ))}
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
