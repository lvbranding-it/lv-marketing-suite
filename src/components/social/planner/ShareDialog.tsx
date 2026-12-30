import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Link2Off, Loader2, RefreshCw } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useClientPageChange, useClientPageStatus } from "@/hooks/useClientPage";
import { monthLabel } from "@/lib/planner/calendar";
import type { SocialBrand } from "@/lib/socialBrands";
import { MAX_CLIENT_MONTHS, PASSWORD_LENGTH, type ClientLanguage, type ClientPageStatus } from "../../../../supabase/functions/_shared/social-client.ts";
import { Chip } from "./networks";

const LANGUAGES: [ClientLanguage, string][] = [["en", "English"], ["es", "Spanish"]];
const sentAt = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The link to send, and what the client does not have yet. */
function Current({ status, busy, onClose }: { status: ClientPageStatus; busy: boolean; onClose: () => Promise<unknown> }) {
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState(false);
  const page = status.page!;
  const link = `${window.location.origin}/plan/${page.token}`;
  if (!page.token) return <p className="rounded-xl border bg-muted/40 p-3 text-sm">The page is off, and its old link no longer works. Turning it on makes a new link.</p>;
  const copy = () => void navigator.clipboard.writeText(link).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2_000); }, () => setCopied(false));
  return (
    <div className="space-y-3 rounded-xl border bg-muted/40 p-3">
      <div className="flex flex-wrap gap-2">
        <Input readOnly aria-label="The client's link" value={link} className="min-w-0 flex-1 basis-56 bg-background text-xs" onFocus={(event) => event.target.select()} />
        <Button type="button" variant="outline" onClick={copy}>{copied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}<span aria-live="polite">{copied ? "Copied" : "Copy"}</span></Button>
        <Button type="button" variant="outline" asChild><a href={link} target="_blank" rel="noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />Open</a></Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground">
          Last updated {sentAt(page.updatedAt)}.{" "}
          {status.waiting > 0 ? <span className="font-medium text-foreground">{status.waiting === 1 ? "1 post is" : `${status.waiting} posts are`} in the client's calendar without the copy. Update to send it.</span>
            : status.changed ? <span className="font-medium text-foreground">The plan or the copy changed since then.</span> : "The client has everything."}
        </p>
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogTrigger asChild><Button type="button" size="sm" variant="ghost" disabled={busy}><Link2Off className="mr-1.5 h-4 w-4" />Turn the link off</Button></AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>Turn the client's link off?</AlertDialogTitle><AlertDialogDescription>Nobody will be able to open it any more. You can turn the page on again later, with a new link.</AlertDialogDescription></AlertDialogHeader>
            <AlertDialogFooter><AlertDialogCancel>Leave it on</AlertDialogCancel><AlertDialogAction onClick={() => void onClose()}>Turn it off</AlertDialogAction></AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}

function ShareForm({ brand, status, month }: { brand: SocialBrand; status: ClientPageStatus; month: string }) {
  const { page } = status;
  const change = useClientPageChange(brand.key);
  const counts = new Map(status.months.map((item) => [item.month, item.posts]));
  const choices = [...new Set([...counts.keys(), ...(page?.months ?? []), month])].sort();
  const [months, setMonths] = useState(() => {
    if (page) return page.months;
    const ahead = choices.filter((item) => item >= month && counts.get(item));
    return ahead.length ? ahead : [month];
  });
  const [language, setLanguage] = useState<ClientLanguage | null>(page?.language ?? null);
  const [locked, setLocked] = useState(page?.hasPassword ?? false);
  // Typed only when there is a new one: the one there is cannot be read back.
  const [password, setPassword] = useState("");
  const [changing, setChanging] = useState(!page?.hasPassword);
  const [done, setDone] = useState(false);
  const posts = months.reduce((sum, item) => sum + (counts.get(item) ?? 0), 0);
  const typed = password.trim();
  const missing = !months.length ? "Choose at least one month." : !language ? "Choose the language of the page." : locked && changing && typed.length < PASSWORD_LENGTH.min ? `Write a password of at least ${PASSWORD_LENGTH.min} characters, or turn it off.` : "";
  const update = () => change.mutate({ action: "update", months, language: language!, password: !locked ? null : changing ? typed : undefined }, { onSuccess: () => { setDone(true); setPassword(""); setChanging(!locked); } });
  const close = () => { setDone(false); return change.mutateAsync({ action: "close" }).catch(() => undefined); };
  const touch = <T,>(set: (value: T) => void) => (value: T) => { setDone(false); set(value); };

  return (
    <div className="space-y-5">
      {page && <Current status={status} busy={change.isPending} onClose={close} />}
      <div className="space-y-2">
        <p id="share-months" className="text-sm font-medium">Months on the page</p>
        <div role="group" aria-labelledby="share-months" className="flex flex-wrap gap-1.5">
          {choices.map((item) => { const on = months.includes(item); return <Chip key={item} on={on} disabled={!on && months.length >= MAX_CLIENT_MONTHS} onClick={() => { setDone(false); setMonths((now) => (on ? now.filter((other) => other !== item) : [...now, item].sort())); }}>{monthLabel(item)}<span className="tabular-nums opacity-70">{counts.get(item) ?? 0}</span></Chip>; })}
        </div>
        <p className="text-xs text-muted-foreground">{posts === 1 ? "1 post is" : `${posts} posts are`} approved, scheduled or published in {months.length === 1 ? "this month" : "these months"}. The client sees only those.</p>
      </div>
      <div className="space-y-2">
        <p id="share-language" className="text-sm font-medium">Language of the page</p>
        <div role="group" aria-labelledby="share-language" className="flex flex-wrap gap-1.5">{LANGUAGES.map(([id, label]) => <Chip key={id} on={language === id} onClick={() => touch(setLanguage)(id)}>{label}</Chip>)}</div>
        <p className="text-xs text-muted-foreground">For the titles, dates and buttons. The copy stays as you wrote it.</p>
      </div>
      <div className="space-y-2">
        <label className="flex items-center justify-between gap-3 text-sm font-medium"><span>Ask for a password</span><Switch checked={locked} onCheckedChange={touch(setLocked)} /></label>
        {locked && (changing ? (
          <div className="space-y-1.5">
            <Label htmlFor="share-password" className="text-xs">{page?.hasPassword ? "New password" : "Password"}</Label>
            <Input id="share-password" autoComplete="off" spellCheck={false} maxLength={PASSWORD_LENGTH.max} value={password} onChange={(event) => touch(setPassword)(event.target.value)} />
            <p className="text-xs text-muted-foreground">Keep it somewhere safe and send it to the client yourself. It cannot be read here later, only changed.</p>
          </div>
        ) : <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>The page has a password.</span><Button type="button" size="sm" variant="outline" onClick={() => setChanging(true)}>Change it</Button></div>)}
      </div>
      <div className="space-y-3 border-t pt-4">
        <p className="text-xs leading-5 text-muted-foreground">The plan and the copy stay as they are now until you update them again. The calendar follows the real posts on its own.</p>
        {change.isError && <p role="alert" className="text-sm text-destructive">{change.error.message}</p>}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground">{done && !change.isPending ? <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300"><Check className="h-4 w-4 shrink-0" />The client's page is up to date.</span> : missing}</p>
          <Button disabled={Boolean(missing) || change.isPending} onClick={update}>{change.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : page?.token && <RefreshCw className="mr-1.5 h-4 w-4" />}{!page ? "Create the client's page" : page.token ? "Update the client's version" : "Turn the page on"}</Button>
        </div>
      </div>
    </div>
  );
}

/** Sends the client the results of the plan: what is approved or out, to look at and nothing else. */
export default function ShareDialog({ brand, month, open, onOpenChange }: { brand: SocialBrand; month: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const status = useClientPageStatus(brand.key, open);
  const { refetch } = status;
  // Posts may have been approved since it was last read.
  useEffect(() => { if (open) void refetch(); }, [open, refetch]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader className="text-left"><DialogTitle>{brand.name}: share with the client</DialogTitle><DialogDescription>A page with the plan, the calendar and the copy, to look at only. It never shows BOSS, drafts, comments or your notes.</DialogDescription></DialogHeader>
        {status.data ? <ShareForm key={brand.key} brand={brand} status={status.data} month={month} />
          : status.isError ? <div role="alert" className="space-y-3 text-sm"><p>{status.error.message}</p><Button size="sm" variant="outline" disabled={status.isFetching} onClick={() => void refetch()}>Try again</Button></div>
            : <div className="grid min-h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
      </DialogContent>
    </Dialog>
  );
}
