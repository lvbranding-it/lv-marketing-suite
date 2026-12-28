import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/hooks/useOrg";
import { creativeFunctionError } from "@/lib/creative-canvas/function-error";
import type { WriterReply, WriterRequest } from "../../supabase/functions/_shared/social-writer.ts";

const db = supabase as any;

/** Asks BOSS for a post's captions. Nothing is saved; the composer decides what to keep. */
export function useWriteCaptions() {
  const { org } = useOrg();
  return useMutation({
    mutationFn: async (request: Omit<WriterRequest, "org_id">) => {
      if (!org) throw new Error("Workspace unavailable");
      const { data, error } = await supabase.functions.invoke("social-writer", { body: { ...request, org_id: org.id } });
      if (error) throw await creativeFunctionError(error);
      return data as WriterReply;
    },
  });
}

export interface WriterProject { id: string; name: string; hasStrategy: boolean }

/** The projects a brand can be linked to, those with a strategy document first. */
export function useWriterProjects(enabled: boolean) {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["writer-projects", org?.id],
    enabled: enabled && Boolean(org),
    queryFn: async (): Promise<WriterProject[]> => {
      const projects = () => db.from("projects").select("id,name").eq("org_id", org!.id);
      const [all, written] = await Promise.all([projects().order("name"), projects().not("marketing_context->>raw_markdown", "is", null)]);
      if (all.error || written.error) throw all.error ?? written.error;
      const documents = new Set((written.data as { id: string }[]).map((project) => project.id));
      return (all.data as { id: string; name: string }[])
        .map((project) => ({ ...project, hasStrategy: documents.has(project.id) }))
        .sort((a, b) => Number(b.hasStrategy) - Number(a.hasStrategy));
    },
    staleTime: 60_000,
  });
}

/** Links a brand's accounts to a client project, or to none. */
export function useLinkBrandProject() {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ accountIds, projectId }: { accountIds: string[]; projectId: string | null }) => {
      const { data, error } = await db.from("social_accounts").update({ project_id: projectId }).in("id", accountIds).select("id");
      // The rules leave out rows a person may not change instead of failing.
      if (error || !data?.length) throw new Error("The client project could not be linked. Only administrators can change it.");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["social-publisher", org?.id] }),
  });
}
