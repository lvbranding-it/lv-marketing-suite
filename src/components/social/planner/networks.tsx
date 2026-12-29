import { Check, Facebook, Instagram, Linkedin, Music2, Youtube, type LucideIcon } from "lucide-react";
import type { SocialPost } from "@/hooks/useSocialPublisher";
import { networkState, type NetworkState, type PieceSummary } from "@/lib/planner/plan";
import { cn } from "@/lib/utils";
import { NETWORK_NAME, PLAN_NETWORKS, type PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";

export const NETWORK_ICON: Record<PlanNetwork, LucideIcon> = { instagram: Instagram, facebook: Facebook, youtube: Youtube, tiktok: Music2, linkedin: Linkedin };

const STATE: Record<NetworkState, { label: string; className: string }> = {
  empty: { label: "no copy yet", className: "border-dashed border-border text-muted-foreground/60" },
  written: { label: "copy ready", className: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200" },
  air: { label: "on air", className: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-400/40 dark:bg-blue-400/10 dark:text-blue-200" },
  done: { label: "published", className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-400/10 dark:text-emerald-200" },
};

/** One small mark per network of the plan, so a glance tells what a piece still lacks. */
export function NetworkMarks({ piece, post, networks }: { piece: PieceSummary; post?: SocialPost; networks: PlanNetwork[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {PLAN_NETWORKS.filter((network) => networks.includes(network)).map((network) => {
        const state = networkState(piece, post, network);
        const Icon = NETWORK_ICON[network];
        const label = `${NETWORK_NAME[network]}: ${STATE[state].label}`;
        return (
          <span key={network} role="img" aria-label={label} title={label} className={cn("relative grid h-6 w-6 place-items-center rounded-md border", STATE[state].className)}>
            <Icon className="h-3.5 w-3.5" />
            {state === "done" && <Check className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-emerald-600 p-0.5 text-white" />}
          </span>
        );
      })}
    </span>
  );
}

const chip = "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";
/** A switch drawn as a chip. */
export function Chip({ on, onClick, disabled, children }: { on: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} className={cn(chip, on ? "border-primary bg-primary/10 text-foreground" : "bg-background text-muted-foreground hover:bg-muted")}>{children}</button>;
}
export function NetworkChips({ value, onChange }: { value: PlanNetwork[]; onChange: (networks: PlanNetwork[]) => void }) {
  return (
    <div role="group" aria-label="Networks" className="flex flex-wrap gap-1.5">
      {PLAN_NETWORKS.map((network) => {
        const Icon = NETWORK_ICON[network];
        const on = value.includes(network);
        return <Chip key={network} on={on} onClick={() => onChange(PLAN_NETWORKS.filter((item) => (item === network ? !on : value.includes(item))))}><Icon className="h-3.5 w-3.5" />{NETWORK_NAME[network]}</Chip>;
      })}
    </div>
  );
}
