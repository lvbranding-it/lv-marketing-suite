import { useMemo, useState } from "react";
import { CalendarRange, FileInput, Flag, Layers, Loader2, Plus, Settings2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import BrandChips from "@/components/social/BrandChips";
import { useToast } from "@/hooks/use-toast";
import { NEW_SETUP, usePlanner, usePlannerChanges } from "@/hooks/useMasterPlanner";
import type { SocialAccount, SocialPost } from "@/hooks/useSocialPublisher";
import type { ImportedPlan } from "@/lib/planner/import";
import { periodLabel, planProgress, planTree, withColumns, withInside, type Plan, type PlanNode, type PlanPiece } from "@/lib/planner/plan";
import type { SocialBrand } from "@/lib/socialBrands";
import { cn } from "@/lib/utils";
import type { PlanLevel } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import ImportDialog from "./ImportDialog";
import PlanDialog, { LEVELS } from "./PlanDialog";
import PlanView, { ProgressLine } from "./PlanView";
import SetupDialog from "./SetupDialog";

const ICON: Record<PlanLevel, LucideIcon> = { goal: Flag, theme: CalendarRange, batch: Layers };
type Editing = { level: PlanLevel; plan: Plan | null; parentId: string | null };

/** The path from the top of the tree to a plan. */
function pathTo(nodes: PlanNode[], id: string | null): PlanNode[] {
  for (const node of nodes) {
    if (node.id === id) return [node];
    const rest = pathTo(node.inside, id);
    if (rest.length) return [node, ...rest];
  }
  return [];
}

/**
 * Where a brand decides what it wants to say, before anything is published: goals,
 * monthly themes, batches of days and the pieces in them, each with BOSS's help.
 */
export default function MasterPlanner({ brands, brandKey, onBrandChange, accounts, posts, timezone, canManage, canLinkProjects, onCreatePost, onOpenPost }: {
  brands: SocialBrand[]; brandKey: string; onBrandChange: (key: string) => void;
  accounts: SocialAccount[]; posts: SocialPost[]; timezone: string; canManage: boolean; canLinkProjects: boolean;
  onCreatePost: (piece: PlanPiece, plan: Plan, brand: SocialBrand) => void; onOpenPost: (post: SocialPost) => void;
}) {
  const brand = brands.find((item) => item.key === brandKey) ?? brands[0];
  if (!brand) return <p className="rounded-xl border border-dashed bg-background p-8 text-center text-sm text-muted-foreground">Connect an account in Connections first. Each brand has its own plans.</p>;
  return (
    <div className="space-y-4">
      <BrandChips brands={brands} value={brand.key} onChange={onBrandChange} allowAll={false} countLabel="Scheduled posts"
        count={(item) => posts.filter((post) => post.workflow_status === "scheduled" && post.social_post_variants.some((variant) => item.accountIds.includes(variant.social_account_id))).length} />
      <BrandPlanner key={brand.key} {...{ brand, accounts, posts, timezone, canManage, canLinkProjects, onOpenPost }} onCreatePost={(piece, plan) => onCreatePost(piece, plan, brand)} />
    </div>
  );
}

function BrandPlanner({ brand, accounts, posts, timezone, canManage, canLinkProjects, onCreatePost, onOpenPost }: {
  brand: SocialBrand; accounts: SocialAccount[]; posts: SocialPost[]; timezone: string; canManage: boolean; canLinkProjects: boolean;
  onCreatePost: (piece: PlanPiece, plan: Plan) => void; onOpenPost: (post: SocialPost) => void;
}) {
  const { toast } = useToast();
  const planner = usePlanner(brand.key);
  const changes = usePlannerChanges(brand.key);
  const remembered = `lv-planner:${brand.key}`;
  const [chosen, setChosen] = useState<string | null>(() => localStorage.getItem(remembered));
  const [editing, setEditing] = useState<Editing | null>(null);
  const [importing, setImporting] = useState(false);
  const [settingUp, setSettingUp] = useState(false);

  const data = planner.data;
  const tree = useMemo(() => planTree(data?.plans ?? []), [data?.plans]);
  const postById = useMemo(() => new Map(posts.map((post) => [post.id, post])), [posts]);
  const networks = useMemo(() => new Map((data?.plans ?? []).map((plan) => [plan.id, plan.networks])), [data?.plans]);
  const progressOf = (node: PlanNode) => {
    const ids = new Set(withInside(node));
    return planProgress((data?.pieces ?? []).filter((piece) => ids.has(piece.plan_id)), postById, (id) => networks.get(id) ?? []);
  };
  const projectId = accounts.find((account) => brand.accountIds.includes(account.id) && account.project_id)?.project_id ?? null;
  const select = (id: string | null) => { setChosen(id); if (id) localStorage.setItem(remembered, id); else localStorage.removeItem(remembered); };

  if (planner.isLoading) return <div className="grid min-h-52 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (!data) return <div role="alert" className="space-y-3 rounded-xl border bg-background p-6 text-sm"><p>{planner.error instanceof Error ? planner.error.message : "The planner could not be loaded."}</p><Button size="sm" variant="outline" onClick={() => void planner.refetch()}>Try again</Button></div>;

  // Without a choice, the batch that is running or comes next.
  const today = new Date().toLocaleDateString("en-CA");
  const suggested = data.plans.filter((plan) => plan.level === "batch" && plan.ends_on >= today).sort((a, b) => a.starts_on.localeCompare(b.starts_on))[0]?.id ?? tree[0]?.id ?? null;
  const path = pathTo(tree, chosen).length ? pathTo(tree, chosen) : pathTo(tree, suggested);
  const node = path[path.length - 1];

  const importPlan = async (plan: ImportedPlan) => {
    const columns = withColumns(data.setup.columns, plan.columns.map((label) => ({ label, hint: "" })));
    if (columns.length !== data.setup.columns.length) await changes.saveSetup.mutateAsync({ columns });
    const idOf = (label: string) => columns.find((column) => column.label.toLowerCase() === label.trim().toLowerCase())?.id;
    const [batch] = await changes.addPlans.mutateAsync([{ level: "batch", name: plan.name, starts_on: plan.starts_on, ends_on: plan.ends_on, notes: plan.notes, networks: plan.networks.length ? plan.networks : data.setup.networks }]);
    try {
      await changes.addPieces.mutateAsync({ planId: batch.id, pieces: plan.pieces.map((piece) => ({ ...piece, extras: Object.fromEntries(Object.entries(piece.extras ?? {}).flatMap(([label, value]) => { const id = idOf(label); return id ? [[id, value]] : []; })) })) });
    } catch (problem) {
      // A batch without its pieces would look like a finished import.
      await changes.removePlan.mutateAsync(batch.id).catch(() => undefined);
      throw problem;
    }
    select(batch.id);
    toast({ description: `${plan.pieces.length} ${plan.pieces.length === 1 ? "piece" : "pieces"} imported.` });
  };

  const row = (item: PlanNode, depth: number): React.ReactNode => {
    const Icon = ICON[item.level];
    const current = item.id === node?.id;
    return (
      <li key={item.id}>
        <button type="button" aria-current={current || undefined} onClick={() => select(item.id)} style={{ paddingLeft: 12 + depth * 16 }}
          className={cn("flex w-full gap-2.5 rounded-lg py-2 pr-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", current ? "bg-primary/10" : "hover:bg-muted")}>
          <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", current ? "text-primary" : "text-muted-foreground")} aria-label={LEVELS[item.level].label} />
          <span className="min-w-0 flex-1 space-y-1">
            <span className="block truncate text-sm font-medium">{item.name}</span>
            {item.name !== periodLabel(item.starts_on, item.ends_on) && <span className="block text-xs text-muted-foreground">{periodLabel(item.starts_on, item.ends_on)}</span>}
            <ProgressLine progress={progressOf(item)} />
          </span>
        </button>
        {item.inside.length > 0 && <ul className="mt-0.5 space-y-0.5">{item.inside.map((child) => row(child, depth + 1))}</ul>}
      </li>
    );
  };
  const START: { level: PlanLevel; title: string; about: string }[] = [
    { level: "goal", title: "Start with the goal", about: "Decide what the quarter or the year is for. BOSS helps you turn it into months, weeks and pieces." },
    { level: "batch", title: "Plan a few days", about: "Go straight to a batch of pieces. You can put it inside a goal later." },
  ];
  const card = "flex h-full w-full flex-col gap-2 rounded-xl border bg-background p-5 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <>
      {!node ? (
        <div className="space-y-4">
          <div><h2 className="text-lg font-semibold">What does {brand.name} want to say?</h2><p className="text-sm text-muted-foreground">Set the objective first, then plan the content that moves it forward.</p></div>
          <div className="grid gap-3 md:grid-cols-3">
            {START.map(({ level, title, about }) => { const Icon = ICON[level]; return <button key={level} type="button" className={card} onClick={() => setEditing({ level, plan: null, parentId: null })}><Icon className="h-5 w-5 text-primary" /><span className="font-medium">{title}</span><span className="text-sm text-muted-foreground">{about}</span></button>; })}
            <button type="button" className={card} onClick={() => setImporting(true)}><FileInput className="h-5 w-5 text-primary" /><span className="font-medium">Import a plan</span><span className="text-sm text-muted-foreground">Bring in the tables you already wrote, from a Workspace page or pasted.</span></button>
          </div>
          <Button variant="outline" size="sm" className="bg-background" onClick={() => setSettingUp(true)}><Settings2 className="mr-1.5 h-4 w-4" />Brand setup</Button>
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <aside aria-label="Plans" className="space-y-2 rounded-xl border bg-background p-2 lg:sticky lg:top-4">
            <div className="flex items-center justify-between gap-2 pl-3">
              <h2 className="text-sm font-medium">Plans</h2>
              <div className="flex items-center">
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Brand setup" title="Brand setup" onClick={() => setSettingUp(true)}><Settings2 className="h-4 w-4" /></Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" className="h-8 px-2"><Plus className="mr-1 h-4 w-4" />New</Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {(["goal", "theme", "batch"] as const).map((level) => { const Icon = ICON[level]; return <DropdownMenuItem key={level} onSelect={() => setEditing({ level, plan: null, parentId: null })}><Icon className="mr-2 h-4 w-4" />{LEVELS[level].label}</DropdownMenuItem>; })}
                    <DropdownMenuSeparator /><DropdownMenuItem onSelect={() => setImporting(true)}><FileInput className="mr-2 h-4 w-4" />Import a plan</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
            <ul className="max-h-64 space-y-0.5 overflow-y-auto lg:max-h-[70vh]">{tree.map((item) => row(item, 0))}</ul>
          </aside>
          <PlanView key={node.id} node={node} trail={path.slice(0, -1)} {...{ data, changes, brand, projectId, posts, timezone, canManage, progressOf, onCreatePost, onOpenPost }}
            onSelect={select} onNew={(level, parentId) => setEditing({ level, plan: null, parentId })} onEdit={() => setEditing({ level: node.level, plan: node, parentId: node.parent_id })} onRemoved={() => select(node.parent_id)} />
        </div>
      )}
      <PlanDialog level={editing?.level ?? "batch"} plan={editing?.plan ?? null} parentId={editing?.parentId ?? null} plans={data.plans} networks={data.setup.networks ?? NEW_SETUP.networks} open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}
        onSave={async (plan) => { if (editing?.plan) await changes.savePlan.mutateAsync({ id: editing.plan.id, ...plan }); else select((await changes.addPlans.mutateAsync([plan]))[0].id); }} />
      <ImportDialog open={importing} onOpenChange={setImporting} onImport={importPlan} />
      <SetupDialog brand={brand} setup={data.setup} projectId={projectId} canLink={canLinkProjects} open={settingUp} onOpenChange={setSettingUp} onSave={(setup) => changes.saveSetup.mutateAsync(setup)} />
    </>
  );
}
