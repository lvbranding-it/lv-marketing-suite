import { useEffect, useRef, useState } from "react";
import { AlertCircle, Bot, ChevronDown, Loader2, Send, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { SocialAccount } from "@/hooks/useSocialPublisher";
import ReferenceBar from "@/components/boss/ReferenceBar";
import { useReferenceChoice } from "@/hooks/useProjectReferences";
import { useLinkBrandProject, useWriteCaptions, useWriterProjects } from "@/hooks/useSocialWriter";
import { visionImage } from "@/lib/creative-canvas/vision-image";
import { socialBrands } from "@/lib/socialBrands";
import type { SocialPlatform } from "@/lib/socialPublisher";
import type { PreviewMedia } from "@/components/social/SocialPostPreview";
import type { WriterGoal, WriterLanguage } from "../../../supabase/functions/_shared/social-writer.ts";

const GOALS: Record<WriterGoal, string> = {
  awareness: "Teach or build awareness",
  engagement: "Start a conversation",
  leads: "Get leads or bookings",
  promotion: "Promote an offer",
  trust: "Build trust",
};
const LANGUAGES: Record<WriterLanguage, string> = { brand: "Brand's language", en: "English", es: "Spanish" };
const CHANGES = [
  { label: "Shorter", instruction: "Make it about half as long. Keep the opening idea, the call to action and any hashtags." },
  { label: "Stronger hook", instruction: "Rewrite the first line so it stops the right person. Keep the rest, adjusting only what no longer follows from it." },
  { label: "Another version", instruction: "Write a different version: another angle, another opening and another structure, with the same facts and goal." },
];
const NO_PROJECT = "none";
const MAX_PICTURES = 10;

/** The composer's text that BOSS fills in. */
export interface WriterText { title: string; facebookCaption: string; instagramCaption: string }

/**
 * BOSS, writing inside the composer. What it writes replaces the captions, and
 * Undo brings back what was there, the team's own words included.
 */
export default function CaptionWriter({ selected, accounts, formats, media, value, onChange, canLink }: {
  /** The post's destinations. BOSS writes as the first one's brand. */
  selected: SocialAccount[];
  accounts: SocialAccount[];
  formats: Partial<Record<SocialPlatform, string>>;
  media: PreviewMedia[];
  value: WriterText;
  onChange: (text: WriterText) => void;
  /** Whether this person may choose the client project a brand reads. */
  canLink: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState("");
  const [goal, setGoal] = useState<WriterGoal>("awareness");
  const [language, setLanguage] = useState<WriterLanguage>("brand");
  const [instruction, setInstruction] = useState("");
  const [history, setHistory] = useState<WriterText[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const write = useWriteCaptions();
  const link = useLinkBrandProject();
  const projects = useWriterProjects(open);

  // The text as it is when BOSS answers, and whether the composer is still open:
  // an answer for a post that was closed must not land in the next one.
  const latest = useRef(value);
  useEffect(() => { latest.current = value; });
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The same picture is sent with every change, so it is shrunk once.
  const shrunk = useRef(new Map<string, Promise<string>>());

  const brands = socialBrands(accounts);
  const brand = brands.find((item) => item.accountIds.includes(selected[0]?.id));
  const others = brand ? brands.filter((item) => item !== brand && selected.some((account) => item.accountIds.includes(account.id))) : [];
  const projectId = accounts.find((account) => brand?.accountIds.includes(account.id) && account.project_id)?.project_id ?? null;
  const project = projects.data?.find((item) => item.id === projectId);
  const choice = useReferenceChoice(open ? projectId : null);

  const video = media.some((item) => item.kind === "video");
  const pictures = media.flatMap((item) => (item.kind === "image" ? [item.url] : item.poster ? [item.poster] : [])).slice(0, MAX_PICTURES);
  const current = {
    ...(formats.facebook !== undefined && value.facebookCaption.trim() ? { facebook: value.facebookCaption } : {}),
    ...(formats.instagram !== undefined && value.instagramCaption.trim() ? { instagram: value.instagramCaption } : {}),
  };
  const hasText = Object.keys(current).length > 0;

  const run = async (label: string, change?: string) => {
    setWorking(label);
    setError("");
    try {
      const images = await Promise.all(pictures.map((url) => {
        const ready = shrunk.current.get(url) ?? visionImage(url, pictures.length > 3 ? 800 : 1024);
        shrunk.current.set(url, ready);
        return ready;
      })).catch(() => { shrunk.current.clear(); throw new Error("One of the pictures could not be read. Remove it and try again."); });
      const reply = await write.mutateAsync({
        account_ids: selected.map((account) => account.id), brief, goal, language, formats, images, video, reference_ids: choice.ids,
        ...(change ? { change: { instruction: change, current } } : {}),
      });
      if (!mounted.current) return;
      const before = latest.current;
      setHistory((items) => [...items, before]);
      setNote(reply.note);
      setInstruction("");
      onChange({
        title: before.title.trim() ? before.title : reply.title,
        facebookCaption: reply.facebook ?? before.facebookCaption,
        instagramCaption: reply.instagram ?? before.instagramCaption,
      });
    } catch (problem) {
      if (mounted.current) setError(problem instanceof Error ? problem.message : "BOSS could not write this. Try again.");
    } finally {
      if (mounted.current) setWorking(null);
    }
  };
  const undo = () => {
    onChange(history[history.length - 1]);
    setHistory((items) => items.slice(0, -1));
    setNote("");
  };
  const chooseProject = async (id: string) => {
    if (!brand) return;
    setError("");
    try { await link.mutateAsync({ accountIds: brand.accountIds, projectId: id === NO_PROJECT ? null : id }); }
    catch (problem) { if (mounted.current) setError(problem instanceof Error ? problem.message : "The client project could not be linked."); }
  };

  return (
    <section aria-label="Write with BOSS" className="rounded-xl border border-primary/30 bg-primary/5">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 rounded-xl p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"><Bot className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">Write with BOSS</span>
          <span className="block text-xs text-muted-foreground">{brand ? `Captions in the voice of ${brand.name}, ready to adjust.` : "Choose a destination first, so BOSS knows the brand."}</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && brand && (
        <div className="space-y-4 border-t border-primary/20 p-4">
          <div className="space-y-1.5">
            <Label htmlFor="writer-brief" className="text-xs">What is this post about?</Label>
            <Textarea id="writer-brief" value={brief} maxLength={20_000} onChange={(event) => setBrief(event.target.value)} rows={4} className="bg-background" placeholder="The idea in a few words, or paste the video's script" />
            <p className="text-[11px] text-muted-foreground">
              {video ? (pictures.length ? "BOSS sees the cover, not the video. Paste the script so the caption matches it." : "BOSS cannot watch the video. Paste its script so the caption matches it.")
                : pictures.length ? `BOSS also reads your ${pictures.length === 1 ? "picture" : `${pictures.length} pictures`}, including the text on ${pictures.length === 1 ? "it" : "them"}.`
                  : "Add the pictures below first if you want BOSS to read them too."}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="writer-goal" className="text-xs">Goal</Label><Select value={goal} onValueChange={(next) => setGoal(next as WriterGoal)}><SelectTrigger id="writer-goal" className="bg-background"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(GOALS).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label htmlFor="writer-language" className="text-xs">Language</Label><Select value={language} onValueChange={(next) => setLanguage(next as WriterLanguage)}><SelectTrigger id="writer-language" className="bg-background"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(LANGUAGES).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select></div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="writer-project" className="text-xs">Client project for {brand.name}</Label>
            {canLink ? (
              <Select value={projectId ?? NO_PROJECT} onValueChange={(id) => void chooseProject(id)} disabled={link.isPending || projects.isLoading}>
                <SelectTrigger id="writer-project" className="bg-background"><SelectValue placeholder="Loading projects…" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PROJECT}>None</SelectItem>
                  {projects.data?.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}{item.hasStrategy ? "" : " (no strategy document yet)"}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : <p id="writer-project" className="text-sm">{project?.name ?? (projectId ? "Linked" : "None")}</p>}
            <p className="text-[11px] text-muted-foreground">
              {projectId ? "BOSS reads its strategy document and the brand's recent captions. Remembered for this brand."
                : canLink ? "Choose it once and BOSS will know the brand's strategy. Until then, it follows the recent captions."
                  : "An administrator can link one. Until then, BOSS follows the brand's recent captions."}
            </p>
          </div>
          {projectId && <ReferenceBar projectId={projectId} choice={choice} />}
          {others.length > 0 && <p className="text-xs text-amber-700">This post also goes to {others.map((item) => item.name).join(" and ")}. BOSS writes as {brand.name}.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={working !== null || (!brief.trim() && !pictures.length)} onClick={() => void run("write")}>
              {working === "write" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Bot className="mr-1.5 h-3.5 w-3.5" />}Write captions
            </Button>
            {hasText && CHANGES.map((change) => (
              <Button key={change.label} type="button" size="sm" variant="outline" className="bg-background" disabled={working !== null} onClick={() => void run(change.label, change.instruction)}>
                {working === change.label && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}{change.label}
              </Button>
            ))}
            {history.length > 0 && <Button type="button" size="sm" variant="ghost" disabled={working !== null} onClick={undo}><Undo2 className="mr-1.5 h-3.5 w-3.5" />Undo</Button>}
          </div>
          {hasText && (
            <div className="flex gap-2">
              <Input aria-label="Ask BOSS for a change" value={instruction} maxLength={2_000} disabled={working !== null} className="bg-background" placeholder="Ask for a change, such as: mention the free consultation"
                onChange={(event) => setInstruction(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter" && instruction.trim()) { event.preventDefault(); void run("ask", instruction.trim()); } }} />
              <Button type="button" size="icon" variant="outline" aria-label="Send to BOSS" className="shrink-0 bg-background" disabled={working !== null || !instruction.trim()} onClick={() => void run("ask", instruction.trim())}>
                {working === "ask" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
          )}
          <div role="status" className="empty:hidden">
            {working !== null ? <p className="text-xs text-muted-foreground">BOSS is writing. It can take up to a minute.</p>
              : note ? <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900"><AlertCircle className="h-4 w-4 shrink-0" /><span><span className="font-medium">From BOSS, not published:</span> {note}</span></p> : null}
          </div>
          {error && <p role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>}
        </div>
      )}
    </section>
  );
}
