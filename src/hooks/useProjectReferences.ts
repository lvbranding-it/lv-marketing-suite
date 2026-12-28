import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { readyFile } from "@/lib/boss/files";
import { fileCents, type ReferenceKind } from "../../supabase/functions/_shared/boss-file-rules.ts";

const db = supabase as any;
const BUCKET = "project-references";
/** A long PDF starts turned off: it can cost more than the rest of the task. */
const DEFAULT_CENTS = 10;

export interface ProjectReference {
  id: string; project_id: string; kind: ReferenceKind; title: string; note: string;
  mime_type: string; file_size: number; pages: number | null; use_by_default: boolean;
  /** A short-lived link to the picture; null for documents. */
  preview: string | null;
}

/** What BOSS keeps at hand for a client project. */
export function useProjectReferences(projectId: string | null | undefined) {
  return useQuery({
    queryKey: ["project-references", projectId],
    enabled: Boolean(projectId),
    // The picture links last an hour.
    staleTime: 30 * 60_000,
    queryFn: async (): Promise<ProjectReference[]> => {
      const { data, error } = await db.from("project_references")
        .select("id,project_id,kind,title,note,mime_type,file_size,pages,use_by_default").eq("project_id", projectId).order("created_at").order("id");
      if (error) throw error;
      const rows = data as ProjectReference[];
      const pictures = rows.filter((row) => row.mime_type === "image/jpeg");
      const { data: links } = pictures.length
        ? await supabase.storage.from(BUCKET).createSignedUrls(pictures.map((row) => `${projectId}/${row.id}`), 3600)
        : { data: [] };
      const link = new Map(pictures.map((row, index) => [row.id, links?.[index]?.signedUrl ?? null]));
      return rows.map((row) => ({ ...row, preview: link.get(row.id) ?? null }));
    },
  });
}

export function useReferenceChanges(projectId: string) {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: ["project-references", projectId] });

  const add = useMutation({
    mutationFn: async (file: File) => {
      const { blob, type, pages } = await readyFile(file);
      const id = crypto.randomUUID();
      const { error } = await supabase.storage.from(BUCKET).upload(`${projectId}/${id}`, blob, { contentType: type });
      if (error) throw error;
      const { error: unsaved } = await db.from("project_references").insert({
        id, project_id: projectId, mime_type: type, file_size: blob.size, pages,
        kind: /logo/i.test(file.name) ? "logo" : type === "application/pdf" ? "brand_guide" : "other",
        title: file.name.replace(/\.[^.]+$/, "").slice(0, 160) || "Reference",
        use_by_default: fileCents({ mime_type: type, file_size: blob.size, pages }) <= DEFAULT_CENTS,
      });
      if (unsaved) {
        await supabase.storage.from(BUCKET).remove([`${projectId}/${id}`]);
        throw unsaved;
      }
    },
    onSettled,
  });
  const update = useMutation({
    mutationFn: async ({ id, ...change }: { id: string } & Partial<Pick<ProjectReference, "kind" | "title" | "note" | "use_by_default">>) => {
      const { error } = await db.from("project_references").update(change).eq("id", id);
      if (error) throw error;
    },
    onSettled,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.from("project_references").delete().eq("id", id);
      if (error) throw error;
      await supabase.storage.from(BUCKET).remove([`${projectId}/${id}`]);
    },
    onSettled,
  });
  return { add, update, remove };
}

/** Which references go with this task: the usual ones, unless switched here. */
export function useReferenceChoice(projectId: string | null | undefined) {
  const { data } = useProjectReferences(projectId);
  const [switched, setSwitched] = useState<Record<string, boolean>>({});
  return useMemo(() => {
    const references = projectId ? data ?? [] : [];
    const isOn = (reference: ProjectReference) => switched[reference.id] ?? reference.use_by_default;
    const on = references.filter(isOn);
    return {
      references, isOn, ids: on.map((reference) => reference.id),
      cents: on.reduce((sum, reference) => sum + fileCents(reference), 0),
      toggle: (reference: ProjectReference) => setSwitched((before) => ({ ...before, [reference.id]: !isOn(reference) })),
    };
  }, [data, projectId, switched]);
}
export type ReferenceChoice = ReturnType<typeof useReferenceChoice>;
