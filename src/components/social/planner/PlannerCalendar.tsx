import { useState } from "react";
import { Bot, Plus } from "lucide-react";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { bandsIn, monthOf, monthRows, shortPeriod, WEEKDAYS, type Band } from "@/lib/planner/calendar";
import { dayLabel, timeLabel, type Plan } from "@/lib/planner/plan";
import { cn } from "@/lib/utils";
import { LOOKS } from "./looks";
import { isNamed, type Board, type Card } from "./usePlannerBoard";

const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const SHOWN = 4;
const GHOST = "ghost-";
/** What BOSS proposes and nobody has kept yet, drawn where it would go. */
interface Ghost { index: number; day: string; at: string | null; title: string; on: boolean }

/** The plan on its days: the week's focus as a band, the posts under it, and what is already on air beside them. */
export default function PlannerCalendar({ board }: { board: Board }) {
  const { month, plans, cards, selection, select, proposal, today } = board;
  const wide = useMediaQuery("(min-width: 768px)");
  const [dragging, setDragging] = useState<Card | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [openDays, setOpenDays] = useState<Set<string>>(new Set());
  const rows = monthRows(month);
  const reply = proposal.reply;
  const ghosts: Ghost[] = reply?.task === "pieces" ? reply.pieces.map((item, index) => ({ index, day: item.day, at: item.at, title: item.theme, on: !proposal.left.has(index) })) : [];
  const parent = proposal.request?.plan;
  // The weeks BOSS proposes take their place among the real ones, so each is drawn over its own days.
  const proposedWeeks: Plan[] = reply?.task === "batches" && parent ? reply.plans.map((item, index) => ({ ...parent, ...item, id: `${GHOST}${index}`, level: "batch", parent_id: parent.id })) : [];
  const drawn = [...plans, ...proposedWeeks];

  const card = (item: Card) => {
    const { icon: Icon, className } = LOOKS[item.status.look];
    const chosen = item.piece ? board.opened?.id === item.id : selection.kind === "air" && selection.id === item.id;
    const movable = !board.blocked(item);
    const open = () => (item.piece ? board.openPost(item.id) : select({ kind: "air", id: item.id }));
    return (
      <div key={item.id} role="button" tabIndex={0} aria-pressed={chosen} data-planner-card={item.id} draggable={wide && movable} title={`${item.status.label}: ${item.title}`}
        aria-label={`${item.title}, ${dayLabel(item.day)}${item.at ? `, ${timeLabel(item.at)}` : ""}, ${item.status.label}`}
        onClick={(event) => { event.stopPropagation(); open(); }}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); open(); } }}
        onDragStart={(event) => { event.dataTransfer.setData("text/plain", item.id); event.dataTransfer.effectAllowed = "move"; setDragging(item); }}
        onDragEnd={() => { setDragging(null); setOver(null); }}
        className={cn("min-w-0 rounded-md border px-1.5 py-1 text-left text-xs leading-snug transition-shadow hover:shadow-md", className, ring, wide && movable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer", chosen && "ring-2 ring-primary", dragging?.id === item.id && "opacity-40")}>
        <span className="flex items-center gap-1 text-[11px] opacity-80"><Icon aria-hidden className="h-3 w-3 shrink-0" /><span className="truncate tabular-nums">{item.at ? timeLabel(item.at) : "No time"}</span></span>
        <span className="line-clamp-2 break-words font-medium">{item.title}</span>
      </div>
    );
  };
  const ghostCard = (item: Ghost) => (
    <button key={`${GHOST}${item.index}`} type="button" aria-pressed={item.on} title={item.on ? "BOSS proposes this. Click to leave it out." : "Left out. Click to bring it back."} onClick={(event) => { event.stopPropagation(); proposal.toggle(item.index); }}
      className={cn("w-full min-w-0 rounded-md border border-dashed border-primary bg-primary/10 px-1.5 py-1 text-left text-xs leading-snug", ring, !item.on && "opacity-50 line-through")}>
      <span className="flex items-center gap-1 text-[11px] text-primary"><Bot aria-hidden className="h-3 w-3 shrink-0" />{item.at ? timeLabel(item.at) : "BOSS"}</span>
      <span className="line-clamp-2 break-words font-medium">{item.title}</span>
    </button>
  );
  const band = (item: Band, column = true) => {
    const place = column ? { gridColumn: `${item.from + 1} / ${item.to + 2}`, gridRow: item.lane + 1 } : undefined;
    const key = `${item.plan?.id ?? "free"}-${item.starts_on}`;
    if (item.plan?.id.startsWith(GHOST)) {
      const index = Number(item.plan.id.slice(GHOST.length));
      const on = !proposal.left.has(index);
      return (
        <button key={key} type="button" style={place} aria-pressed={on} onClick={() => proposal.toggle(index)} title={on ? "BOSS proposes this. Click to leave it out." : "Left out. Click to bring it back."}
          className={cn("flex min-w-0 items-center gap-1.5 rounded-md border border-dashed border-primary bg-primary/10 px-2 py-1 text-left text-xs", ring, !on && "opacity-50 line-through")}><Bot aria-hidden className="h-3.5 w-3.5 shrink-0 text-primary" /><span className="truncate font-medium">{item.plan.name}</span></button>
      );
    }
    if (item.plan) {
      const { plan } = item;
      const chosen = selection.kind === "week" && selection.id === plan.id;
      return (
        <button key={key} type="button" style={place} aria-pressed={chosen} title={`${plan.name}, ${shortPeriod(plan)}`} onClick={() => select({ kind: "week", id: plan.id })}
          className={cn("flex min-w-0 items-baseline gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors", ring, chosen ? "bg-foreground text-background" : "bg-muted hover:bg-muted-foreground/20")}>
          <span className="truncate font-medium">{isNamed(plan) ? plan.name : "No focus yet"}</span><span className="hidden shrink-0 opacity-70 2xl:inline">{shortPeriod(plan)}</span>
        </button>
      );
    }
    if (item.ends_on < today || (monthOf(item.starts_on) !== month && monthOf(item.ends_on) !== month)) return null;
    const chosen = selection.kind === "gap" && selection.starts_on === item.starts_on;
    const narrow = column && item.to - item.from < 2;
    return (
      <button key={key} type="button" style={place} aria-pressed={chosen} aria-label={`Plan ${shortPeriod(item)}`} title={`Plan ${shortPeriod(item)}`} onClick={() => select({ kind: "gap", starts_on: item.starts_on, ends_on: item.ends_on })}
        className={cn("flex min-w-0 items-center justify-center gap-1 rounded-md border border-dashed px-1 py-1 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground", ring, chosen && "border-solid border-primary text-foreground")}>
        <Plus aria-hidden className="h-3.5 w-3.5 shrink-0" />{!narrow && <span className="truncate">Plan these days</span>}
      </button>
    );
  };
  const add = (day: string, className?: string) => <button type="button" aria-label={`Add a post on ${dayLabel(day)}`} title="Add a post" onClick={(event) => { event.stopPropagation(); select({ kind: "day", day }); }} className={cn("grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground", ring, className)}><Plus className="h-4 w-4" /></button>;
  const inside = (day: string) => ({ items: cards.filter((item) => item.day === day), proposed: ghosts.filter((item) => item.day === day) });

  if (!wide) return (
    <div className="space-y-4" aria-label="Plan by day">
      {rows.map((row) => {
        const days = row.filter((day) => monthOf(day) === month);
        return (
          <section key={row[0]} className="space-y-1.5">
            <div className="flex flex-col gap-1 [&>button]:w-full">{bandsIn(row, drawn).sort((a, b) => a.from - b.from).map((item) => band(item, false))}</div>
            <ul className="divide-y rounded-lg border">
              {days.map((day) => {
                const { items, proposed } = inside(day);
                return (
                  <li key={day} className={cn("flex items-start gap-2 p-2", selection.kind === "day" && selection.day === day && "bg-primary/5")}>
                    <span className={cn("w-12 shrink-0 pt-1 text-xs", day === today ? "font-semibold text-primary" : "text-muted-foreground")}>{dayLabel(day).slice(0, 3)} {Number(day.slice(8))}</span>
                    <div className="grid min-w-0 flex-1 gap-1.5">{items.map(card)}{proposed.map(ghostCard)}</div>
                    {add(day, "h-8 w-8 shrink-0")}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
  return (
    <div className="overflow-hidden rounded-lg border" aria-label="Plan by day">
      <div className="grid grid-cols-7 border-b bg-muted/40">{WEEKDAYS.map((name) => <div key={name} className="py-1.5 text-center text-xs font-medium text-muted-foreground">{name}</div>)}</div>
      {rows.map((row) => (
        <div key={row[0]} className="border-b last:border-b-0">
          <div className="grid grid-cols-7 gap-1 px-1 pt-1">{bandsIn(row, drawn).map((item) => band(item))}</div>
          <div className="grid grid-cols-7">
            {row.map((day) => {
              const { items, proposed } = inside(day);
              const expanded = openDays.has(day);
              const chosen = selection.kind === "day" && selection.day === day;
              return (
                <div key={day} data-planner-day={day} onClick={() => select({ kind: "day", day })}
                  onDragOver={(event) => { if (dragging) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(day); } }}
                  onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(null); }}
                  onDrop={(event) => { event.preventDefault(); const moved = dragging; setDragging(null); setOver(null); if (moved) board.moveCard(moved, day); }}
                  className={cn("group min-h-24 min-w-0 cursor-pointer border-r p-1 transition-colors last:border-r-0", monthOf(day) !== month && "bg-muted/30", chosen && "bg-primary/5 ring-2 ring-inset ring-primary/50", over === day && "bg-primary/10 ring-2 ring-inset ring-primary")}>
                  <div className="mb-1 flex h-6 items-center justify-between">
                    <span className={cn("grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs tabular-nums", day === today ? "bg-primary font-semibold text-primary-foreground" : monthOf(day) === month ? "" : "text-muted-foreground/70")}>{Number(day.slice(8))}</span>
                    {add(day, "opacity-0 focus-visible:opacity-100 group-hover:opacity-100")}
                  </div>
                  <div className="space-y-1">
                    {(expanded ? items : items.slice(0, SHOWN)).map(card)}
                    {proposed.map(ghostCard)}
                    {items.length > SHOWN && <button type="button" onClick={(event) => { event.stopPropagation(); setOpenDays((current) => { const next = new Set(current); if (!next.delete(day)) next.add(day); return next; }); }} className={cn("rounded px-1 text-xs text-muted-foreground hover:text-foreground", ring)}>{expanded ? "Show less" : `${items.length - SHOWN} more`}</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
