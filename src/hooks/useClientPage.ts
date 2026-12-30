import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOrg } from "@/hooks/useOrg";
import { supabase } from "@/integrations/supabase/client";
import type { ClientFeed } from "@/lib/client-plan/view";
import { creativeFunctionError } from "@/lib/creative-canvas/function-error";
import type { ClientAnswer, ClientPageStatus, ClientRequest } from "../../supabase/functions/_shared/social-client.ts";

async function ask<T>(body: ClientRequest): Promise<T> {
  const { data, error } = await supabase.functions.invoke("social-client", { body });
  if (error) throw await creativeFunctionError(error);
  return data as T;
}

/** The team's side: what a brand's client page is, and what sending it again would change. */
export function useClientPageStatus(brandKey: string, enabled: boolean) {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["client-page", org?.id, brandKey], enabled: Boolean(org) && enabled, retry: false, staleTime: 60_000,
    queryFn: () => ask<ClientPageStatus>({ action: "status", org_id: org!.id, brand_key: brandKey }),
  });
}
export function useClientPageChange(brandKey: string) {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: Pick<Extract<ClientRequest, { action: "update" }>, "action" | "months" | "language" | "password"> | { action: "close" }) => ask<ClientPageStatus>({ ...change, org_id: org!.id, brand_key: brandKey } as ClientRequest),
    onSuccess: (status) => queryClient.setQueryData(["client-page", org?.id, brandKey], status),
  });
}

// A browser that opened a page with its password keeps a pass for it, so the
// client is not asked again. Some browsers forbid storage: then it lasts
// until the tab closes.
const passes = new Map<string, string>();
const passKey = (token: string) => `client-plan:${token}`;
const readPass = (token: string) => { try { return localStorage.getItem(passKey(token)) ?? passes.get(token); } catch { return passes.get(token); } };
function keepPass(token: string, answer: ClientAnswer) {
  const pass = answer.state === "open" ? answer.pass : null;
  if (pass) passes.set(token, pass); else passes.delete(token);
  try { if (pass) localStorage.setItem(passKey(token), pass); else localStorage.removeItem(passKey(token)); } catch { /* The one in memory is enough. */ }
}

/** The client's side. It is read again when they come back to the tab, so the calendar stays right. */
export function useClientPlan(token: string) {
  const queryClient = useQueryClient();
  const queryKey = ["client-plan", token];
  const query = useQuery({
    queryKey, staleTime: 60_000, refetchOnWindowFocus: true,
    retry: (count, error) => (error as { status?: number }).status !== 400 && count < 2,
    queryFn: async () => {
      const answer = await ask<ClientAnswer>({ action: "open", token, pass: readPass(token) });
      keepPass(token, answer);
      return answer;
    },
  });
  const unlock = useMutation({
    mutationFn: (password: string) => ask<ClientAnswer>({ action: "open", token, password }),
    onSuccess: (answer) => { if (answer.state === "open" || answer.state === "gone") { keepPass(token, answer); queryClient.setQueryData(queryKey, answer); } },
  });
  return { query, unlock };
}
export function useClientFeed(token: string, enabled: boolean) {
  return useQuery({
    queryKey: ["client-feed", token], enabled, staleTime: 15 * 60_000, retry: 1,
    queryFn: async () => (await ask<{ feed?: ClientFeed | null }>({ action: "feed", token, pass: readPass(token) })).feed ?? null,
  });
}
