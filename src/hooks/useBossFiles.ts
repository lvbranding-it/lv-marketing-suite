import { useCallback, useState } from "react";
import { useLanguage } from "@/hooks/useLanguage";
import { toast } from "@/hooks/use-toast";
import { BossFileError, messageFile } from "@/lib/boss/files";
import { MAX_FILES, type BossFile } from "../../supabase/functions/_shared/boss-file-rules.ts";

/** Why a file was not added, in the person's language. */
export function useFileProblem() {
  const { t } = useLanguage();
  return useCallback((error: unknown, name: string) => {
    toast({ variant: "destructive", description: t(`boss.file.${error instanceof BossFileError ? error.problem : "open"}`, { name }) });
  }, [t]);
}

/** The files waiting to go with the next message. */
export function useBossFiles() {
  const { t } = useLanguage();
  const problem = useFileProblem();
  const [files, setFiles] = useState<BossFile[]>([]);
  const [preparing, setPreparing] = useState(false);

  const add = useCallback(async (chosen: File[]) => {
    if (!chosen.length) return;
    setPreparing(true);
    // One at a time: a camera's photo takes a hundred megabytes while it is open.
    const ready: BossFile[] = [];
    for (const file of chosen.slice(0, MAX_FILES)) {
      try { ready.push(await messageFile(file)); } catch (error) { problem(error, file.name); }
    }
    setFiles((before) => {
      const all = [...before, ...ready];
      if (all.length > MAX_FILES || chosen.length > MAX_FILES) queueMicrotask(() => toast({ description: t("boss.file.limit", { count: MAX_FILES }) }));
      return all.slice(0, MAX_FILES);
    });
    setPreparing(false);
  }, [problem, t]);

  const remove = useCallback((index: number) => setFiles((before) => before.filter((_, at) => at !== index)), []);
  return { files, setFiles, add, remove, preparing, full: files.length >= MAX_FILES };
}
