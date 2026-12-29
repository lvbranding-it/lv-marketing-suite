import { useEffect, useMemo, useState } from "react";
import { FileText, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { loadPageHtml, useWorkspacePages } from "@/hooks/useMasterPlanner";
import { readPlan, sourceFromHtml, sourceFromText, type ImportedPlan } from "@/lib/planner/import";
import { dayLabel, periodLabel, timeLabel } from "@/lib/planner/plan";
import { NETWORK_NAME } from "../../../../supabase/functions/_shared/social-plan-rules.ts";

const SHOWN = 6;

/** Brings in a plan the team already wrote as tables, word for word. */
export default function ImportDialog({ open, onOpenChange, onImport }: { open: boolean; onOpenChange: (open: boolean) => void; onImport: (plan: ImportedPlan) => Promise<unknown> }) {
  const pages = useWorkspacePages(open);
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<ImportedPlan | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setSearch(""); setFound(null); setError(""); } }, [open]);

  const matches = useMemo(() => {
    const titles = new Map((pages.data ?? []).map((page) => [page.id, page.title]));
    const words = search.toLowerCase().trim();
    return (pages.data ?? []).map((page) => ({ ...page, inside: titles.get(page.parent_id ?? "") ?? "" }))
      .filter((page) => `${page.title} ${page.inside}`.toLowerCase().includes(words)).slice(0, SHOWN);
  }, [pages.data, search]);

  const show = (source: Parameters<typeof readPlan>[0]) => {
    const plan = readPlan(source, new Date().toLocaleDateString("en-CA"));
    if (!plan) return setError("There is no table with dates in it. The planner looks for a table with a column named Date or Day.");
    setError("");
    setFound(plan);
    setName(plan.name || periodLabel(plan.starts_on, plan.ends_on));
  };
  const openPage = async (id: string, title: string) => {
    setBusy(id);
    try { show(sourceFromHtml(await loadPageHtml(id), title)); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "That page could not be opened."); }
    finally { setBusy(""); }
  };
  const save = async () => {
    if (!found) return;
    setBusy("save");
    setError("");
    try { await onImport({ ...found, name: name.trim() || periodLabel(found.starts_on, found.ends_on) }); onOpenChange(false); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "The plan could not be imported."); }
    finally { setBusy(""); }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next || busy !== "save") onOpenChange(next); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader className="text-left"><DialogTitle>Import a plan</DialogTitle><DialogDescription>From tables you already wrote, one row per day. The words come in as they are, and it does not use BOSS credits.</DialogDescription></DialogHeader>
        {!found ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="import-search" className="text-xs">From a Workspace page</Label>
              <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input id="import-search" value={search} className="pl-9" placeholder="Search your pages" onChange={(event) => setSearch(event.target.value)} /></div>
              <div className="divide-y rounded-lg border">
                {pages.isLoading ? <p className="p-3 text-sm text-muted-foreground">Loading your pages…</p>
                  : matches.length ? matches.map((page) => (
                    <button key={page.id} type="button" disabled={Boolean(busy)} onClick={() => void openPage(page.id, page.title)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                      {busy === page.id ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />}
                      <span className="min-w-0 flex-1 truncate">{page.title || "Untitled"}</span>{page.inside && <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{page.inside}</span>}
                    </button>
                  )) : <p className="p-3 text-sm text-muted-foreground">{pages.isError ? "Your pages could not be loaded." : "No page with that name."}</p>}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="import-paste" className="text-xs">Or paste the tables</Label>
              <Textarea id="import-paste" rows={3} value="" placeholder="Paste from a document, a spreadsheet or a chat" onChange={(event) => show(sourceFromText(event.target.value))}
                onPaste={(event) => {
                  const html = event.clipboardData.getData("text/html");
                  if (!/<table/i.test(html)) return;
                  event.preventDefault();
                  show(sourceFromHtml(html));
                }} />
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="import-name" className="text-xs">Name</Label><Input id="import-name" value={name} maxLength={160} onChange={(event) => setName(event.target.value)} /></div>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-muted-foreground">Dates</dt><dd>{periodLabel(found.starts_on, found.ends_on)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Copy for</dt><dd>{found.networks.map((network) => NETWORK_NAME[network]).join(", ") || "No network yet"}</dd></div>
              {found.columns.length > 0 && <div><dt className="text-xs text-muted-foreground">Columns for this brand</dt><dd>{found.columns.join(", ")}</dd></div>}
              {found.notes && <div><dt className="text-xs text-muted-foreground">Production notes</dt><dd className="line-clamp-2">{found.notes}</dd></div>}
            </dl>
            <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border text-sm">
              {found.pieces.map((piece, index) => (
                <li key={index} className="flex gap-3 px-3 py-2"><span className="w-36 shrink-0 text-muted-foreground">{dayLabel(piece.day)}{piece.at && `, ${timeLabel(piece.at)}`}</span><span className="min-w-0 flex-1 truncate">{piece.theme || piece.instagram_caption || "No theme"}</span></li>
              ))}
            </ul>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          {found && <Button variant="ghost" disabled={Boolean(busy)} onClick={() => setFound(null)}>Choose another</Button>}
          <Button variant="outline" disabled={busy === "save"} onClick={() => onOpenChange(false)}>Cancel</Button>
          {found && <Button disabled={Boolean(busy)} onClick={() => void save()}>{busy === "save" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Import {found.pieces.length} {found.pieces.length === 1 ? "piece" : "pieces"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
