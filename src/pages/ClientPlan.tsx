import { useEffect, useRef, useState, type FormEvent } from "react";
import { useParams } from "react-router";
import { CalendarDays, Download, Flag, Instagram, Link2Off, LayoutList, Loader2, LockKeyhole, Text, WifiOff, type LucideIcon } from "lucide-react";
import LVLogo from "@/components/LVLogo";
import { CalendarView, CopyView, InstagramView, PlanView } from "@/components/client-plan/views";
import { PostWindow } from "@/components/client-plan/parts";
import { BrandAvatar } from "@/components/social/BrandChips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useClientPlan } from "@/hooks/useClientPage";
import { firstMonth } from "@/lib/client-plan/view";
import { monthName, spanName, updatedName, WORDS, zoneName, type Words } from "@/lib/client-plan/words";
import { cn } from "@/lib/utils";
import type { ClientLanguage, ClientPlan as Plan, ClientPost } from "../../supabase/functions/_shared/social-client.ts";
import { monthOf } from "../../supabase/functions/_shared/social-plan-rules.ts";

type View = keyof Words["tabs"];
const VIEWS: { id: View; icon: LucideIcon }[] = [{ id: "plan", icon: LayoutList }, { id: "calendar", icon: CalendarDays }, { id: "copy", icon: Text }, { id: "instagram", icon: Instagram }];

const PreparedBy = ({ words }: { words: Words }) => <p className="flex items-center gap-2 text-sm text-muted-foreground"><LVLogo size={24} className="shrink-0" />{words.preparedBy} LV Branding</p>;

/** Everything that is not the plan: a closed link, a password, a problem. */
function Notice({ icon: Icon, title, text, words, children }: { icon: LucideIcon; title: string; text: string; words: Words; children?: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-neutral-50 p-5 text-foreground">
      <div className="w-full max-w-sm space-y-8">
        <div className="space-y-5 rounded-xl border bg-background p-6 sm:p-8">
          <Icon aria-hidden className="h-6 w-6 text-primary" />
          <div className="space-y-1.5"><h1 className="text-balance text-xl font-semibold">{title}</h1><p className="text-sm leading-relaxed text-muted-foreground">{text}</p></div>
          {children}
        </div>
        <div className="flex justify-center"><PreparedBy words={words} /></div>
      </div>
    </main>
  );
}

function Password({ words, busy, problem, onSubmit }: { words: Words; busy: boolean; problem: string; onSubmit: (password: string) => void }) {
  const [password, setPassword] = useState("");
  const submit = (event: FormEvent) => { event.preventDefault(); if (password.trim() && !busy) onSubmit(password.trim()); };
  return (
    <Notice icon={LockKeyhole} title={words.password.title} text={words.password.text} words={words}>
      <form onSubmit={submit} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="plan-password">{words.password.label}</Label>
          <Input id="plan-password" type="password" autoFocus autoComplete="current-password" maxLength={60} value={password} aria-invalid={Boolean(problem)} aria-describedby={problem ? "plan-password-problem" : undefined} onChange={(event) => setPassword(event.target.value)} />
        </div>
        {problem && <p id="plan-password-problem" role="alert" className="text-sm text-destructive">{problem}</p>}
        <Button type="submit" className="w-full" disabled={busy || !password.trim()}>{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{words.password.open}</Button>
      </form>
    </Notice>
  );
}

/** The months the team shared. When they do not fit, the chosen one is brought into sight. */
function Months({ months, value, onChange, language, words, className }: { months: string[]; value: string; onChange: (month: string) => void; language: ClientLanguage; words: Words; className?: string }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = list.current;
    const item = row?.querySelector<HTMLElement>("[aria-checked=true]");
    if (row && item) row.scrollLeft = item.offsetLeft - (row.clientWidth - item.offsetWidth) / 2;
  }, [value]);
  return (
    <div ref={list} role="radiogroup" aria-label={words.month} className={cn("relative flex gap-1 overflow-x-auto [scrollbar-width:none]", className)}>
      {months.map((month) => (
        <button key={month} type="button" role="radio" aria-checked={month === value} onClick={() => onChange(month)}
          className={cn("shrink-0 rounded-full px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", month === value ? "bg-foreground font-medium text-background" : "text-muted-foreground hover:bg-muted")}>{monthName(month, language)}</button>
      ))}
    </div>
  );
}

function PlanPage({ token, plan }: { token: string; plan: Plan }) {
  const { language } = plan;
  const words = WORDS[language];
  const [chosen, setChosen] = useState("");
  const [view, setView] = useState<View>("plan");
  const [openId, setOpenId] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useState("");
  // A month the team took off the page since is not on it any more.
  const month = plan.months.find((item) => item.month === chosen) ?? plan.months.find((item) => item.month === firstMonth(plan.months, plan.today));
  if (!month) return <Notice icon={CalendarDays} title={plan.brand.name} text={words.empty} words={words} />;
  const posts = plan.posts.filter((post) => monthOf(post.day) === month.month);
  const goals = plan.goals.filter((goal) => monthOf(goal.starts_on) <= month.month && month.month <= monthOf(goal.ends_on));
  const views = VIEWS.filter((item) => item.id !== "instagram" || plan.instagram);
  const shared = { language, words, onOpen: (post: ClientPost) => setOpenId(post.id) };
  const download = async () => {
    setMaking(true);
    setProblem("");
    try { const { downloadPlanPdf } = await import("@/lib/client-plan/pdf"); await downloadPlanPdf(plan, month, goals, posts); }
    catch (error) { console.error("PDF failed", error); setProblem(words.downloadError); }
    finally { setMaking(false); }
  };

  return (
    <div className="min-h-dvh bg-neutral-50 text-foreground">
      <header className="border-b bg-background">
        <div className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-6 sm:py-8">
          <div className="flex items-center gap-4">
            <BrandAvatar name={plan.brand.name} imageUrl={plan.brand.imageUrl} className="h-12 w-12 text-base sm:h-14 sm:w-14" />
            <div className="min-w-0 flex-1"><p className="text-sm text-muted-foreground">{words.title}</p><h1 className="truncate text-lg font-semibold sm:text-xl" title={plan.brand.name}>{plan.brand.name}</h1></div>
            <div className="hidden sm:block"><PreparedBy words={words} /></div>
          </div>
          {goals.map((goal) => (
            <section key={`${goal.starts_on}${goal.name}`} className="max-w-3xl space-y-2">
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"><Flag aria-hidden className="h-4 w-4 text-primary" />{words.goal}, {spanName(goal, language, true)}</p>
              <h2 className="text-balance text-2xl font-semibold leading-tight sm:text-4xl">{goal.name}</h2>
              {goal.objective && <p className="max-w-[65ch] whitespace-pre-line leading-relaxed text-muted-foreground">{goal.objective}</p>}
            </section>
          ))}
        </div>
      </header>

      <Tabs value={view} onValueChange={(value) => setView(value as View)}>
        <div className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6">
            {plan.months.length > 1 && (
              <Months months={plan.months.map((item) => item.month)} value={month.month} onChange={setChosen} language={language} words={words}
                className={cn("order-2 min-w-0 basis-full md:order-1 md:flex-1 md:basis-0", view === "instagram" && "hidden md:invisible md:flex")} />
            )}
            <TabsList aria-label={words.views} className="order-1 h-10 max-w-full flex-1 sm:flex-none md:order-2">
              {views.map(({ id, icon: Icon }) => <TabsTrigger key={id} value={id} className="flex-1 px-2 text-[13px] sm:px-3 sm:text-sm"><Icon aria-hidden className="mr-1.5 hidden h-4 w-4 sm:block" />{words.tabs[id]}</TabsTrigger>)}
            </TabsList>
          </div>
        </div>

        <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
          {/* The Instagram grid is every month at once. */}
          {view !== "instagram" && <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
            <section className="min-w-0 max-w-3xl flex-1 basis-72 space-y-1.5">
              <p className="text-sm text-muted-foreground">{monthName(month.month, language)}</p>
              {month.theme?.name && <h2 className="text-balance text-xl font-semibold leading-snug sm:text-2xl">{month.theme.name}</h2>}
              {month.theme?.objective && <p className="max-w-[65ch] whitespace-pre-line leading-relaxed text-muted-foreground">{month.theme.objective}</p>}
            </section>
            {posts.length > 0 && (
              <div className="space-y-1.5">
                <Button variant="outline" disabled={making} onClick={() => void download()}>{making ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}{making ? words.downloading : words.download}</Button>
                {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
              </div>
            )}
          </div>}
          <TabsContent value="plan" className="mt-0"><PlanView month={month} posts={posts} {...shared} /></TabsContent>
          <TabsContent value="calendar" className="mt-0"><CalendarView month={month} posts={posts} today={plan.today} {...shared} /></TabsContent>
          <TabsContent value="copy" className="mt-0"><CopyView posts={posts} {...shared} /></TabsContent>
          {plan.instagram && <TabsContent value="instagram" className="mt-0"><InstagramView token={token} plan={plan} {...shared} /></TabsContent>}
          <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t pt-6 text-sm text-muted-foreground">
            <p>{words.updated(updatedName(plan.updatedAt, language))}. {words.times(zoneName(plan.timezone, language))}</p>
            <PreparedBy words={words} />
          </footer>
        </main>
      </Tabs>
      <PostWindow post={plan.posts.find((post) => post.id === openId) ?? null} language={language} words={words} onClose={() => setOpenId(null)} />
    </div>
  );
}

/** What a client opens with the link the team sent: the plan, the calendar and the copy, to look at. */
export default function ClientPlan() {
  const { token = "" } = useParams();
  const { query, unlock } = useClientPlan(token);
  const answer = query.data;
  const plan = answer?.state === "open" ? answer.plan : null;
  // Until the server says which language the page is in, the reader's own.
  const guess: ClientLanguage = navigator.language.toLowerCase().startsWith("es") ? "es" : "en";
  const language = plan?.language ?? (answer && "language" in answer ? answer.language : guess);
  const words = WORDS[language];
  const title = plan ? `${plan.brand.name} | ${words.title}` : words.title;

  useEffect(() => {
    const { lang } = document.documentElement;
    const before = document.title;
    const robots = Object.assign(document.createElement("meta"), { name: "robots", content: "noindex, nofollow" });
    document.head.append(robots);
    document.documentElement.lang = language;
    document.title = title;
    return () => { robots.remove(); document.documentElement.lang = lang; document.title = before; };
  }, [language, title]);

  if (query.isLoading) return <main className="grid min-h-dvh place-items-center bg-neutral-50"><p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />{words.loading}</p></main>;
  if (plan) return <PlanPage token={token} plan={plan} />;
  if (answer?.state === "gone" || (query.error as { status?: number } | null)?.status === 400) return <Notice icon={Link2Off} title={words.gone.title} text={words.gone.text} words={words} />;
  if (!answer) return <Notice icon={WifiOff} title={words.failed.title} text={words.failed.text} words={words}><Button disabled={query.isFetching} onClick={() => void query.refetch()}>{query.isFetching && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{words.failed.again}</Button></Notice>;
  const reply = unlock.data?.state;
  return <Password words={words} busy={unlock.isPending} problem={unlock.isError ? words.failed.text : reply === "wrong" ? words.password.wrong : reply === "wait" ? words.password.wait : ""} onSubmit={(password) => unlock.mutate(password)} />;
}
