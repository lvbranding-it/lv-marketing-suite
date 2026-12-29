import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useLinkBrandProject, useWriterProjects } from "@/hooks/useSocialWriter";
import type { SocialBrand } from "@/lib/socialBrands";

const NO_PROJECT = "none";

/** The client project BOSS reads for a brand, chosen once and used in the composer and the planner. */
export default function BrandProjectSelect({ id, brand, projectId, canLink }: { id: string; brand: SocialBrand; projectId: string | null; canLink: boolean }) {
  const { toast } = useToast();
  const link = useLinkBrandProject();
  const projects = useWriterProjects(true);
  const choose = async (value: string) => {
    try { await link.mutateAsync({ accountIds: brand.accountIds, projectId: value === NO_PROJECT ? null : value }); }
    catch (problem) { toast({ variant: "destructive", description: problem instanceof Error ? problem.message : "The client project could not be linked." }); }
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">Client project for {brand.name}</Label>
      {canLink ? (
        <Select value={projectId ?? NO_PROJECT} onValueChange={(value) => void choose(value)} disabled={link.isPending || projects.isLoading}>
          <SelectTrigger id={id} className="bg-background"><SelectValue placeholder="Loading projects…" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_PROJECT}>None</SelectItem>
            {projects.data?.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}{item.hasStrategy ? "" : " (no strategy document yet)"}</SelectItem>)}
          </SelectContent>
        </Select>
      ) : <p id={id} className="text-sm">{projects.data?.find((item) => item.id === projectId)?.name ?? (projectId ? "Linked" : "None")}</p>}
      <p className="text-[11px] text-muted-foreground">
        {projectId ? "BOSS reads its strategy document and the brand's recent captions. Remembered for this brand."
          : canLink ? "Choose it once and BOSS will know the brand's strategy. Until then, it follows the recent captions."
            : "An administrator can link one. Until then, BOSS follows the brand's recent captions."}
      </p>
    </div>
  );
}
