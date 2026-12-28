import { useState, useCallback } from "react";
import { runSkillStream, type Message } from "@/lib/claude";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";
import { useOrg } from "./useOrg";
import { useLanguage } from "./useLanguage";
import type { Skill } from "@/data/skills";
import type { BossFile } from "../../supabase/functions/_shared/boss-file-rules.ts";

interface SkillRunnerState {
  streaming: boolean;
  streamedText: string;
  conversationHistory: Message[];
  error: string | null;
}

export function useSkillRunner() {
  const { user } = useAuth();
  const { org } = useOrg();
  const { language } = useLanguage();

  const [state, setState] = useState<SkillRunnerState>({
    streaming: false,
    streamedText: "",
    conversationHistory: [],
    error: null,
  });

  /** Resolves to whether BOSS answered, so the page can give back what was typed and attached. */
  const run = useCallback(
    async (
      userMessage: string,
      skill: Skill,
      marketingContext?: Record<string, unknown>,
      branchId?: string | null,
      material: { files?: BossFile[]; projectId?: string | null; referenceIds?: string[] } = {},
    ): Promise<boolean> => {
      const files = material.files ?? [];
      let answered = false;
      setState((prev) => ({
        ...prev,
        streaming: true,
        error: null,
      }));

      await runSkillStream(
        {
          skillSystemPrompt: `${skill.systemPrompt}\n\n${
            language === "es"
              ? "Important: respond in Spanish for all user-facing content. Keep brand names, product names, URLs, code, metrics, and technical acronyms unchanged when appropriate."
              : "Important: respond in English for all user-facing content unless the user explicitly asks otherwise."
          }`,
          userMessage,
          conversationHistory: state.conversationHistory,
          marketingContext,
          orgId: org?.id,
          branchId: branchId ?? null,
          sourceType: "ai_skill",
          attachments: files,
          projectId: material.projectId ?? null,
          referenceIds: material.referenceIds ?? [],
        },
        {
          onToken: (token) => {
            setState((prev) => ({
              ...prev,
              streamedText: prev.streamedText + token,
            }));
          },
          onComplete: (fullText) => {
            answered = true;
            setState((prev) => ({
              ...prev,
              streaming: false,
              conversationHistory: [
                ...prev.conversationHistory,
                { role: "user", content: userMessage, ...(files.length ? { files } : {}) },
                { role: "assistant", content: fullText },
              ],
              streamedText: "",
            }));
          },
          onError: (error) => {
            setState((prev) => ({
              ...prev,
              streaming: false,
              // What came before a break belongs to no answer; the next one starts clean.
              streamedText: "",
              error: error.message,
            }));
          },
        }
      );
      return answered;
    },
    [state.conversationHistory, org?.id, language]
  );

  const saveOutput = useCallback(
    async (
      skill: Skill,
      inputData: Record<string, string>,
      outputText: string,
      title: string,
      projectId?: string
    ) => {
      if (!user || !org) throw new Error("Not authenticated");

      const { error } = await supabase.from("skill_outputs").insert({
        org_id: org.id,
        branch_id: inputData.branch_id ?? null,
        project_id: projectId ?? null,
        user_id: user.id,
        skill_id: skill.id,
        skill_name: skill.name,
        input_data: inputData,
        output_text: outputText,
        title: title || null,
      });

      if (error) throw error;
    },
    [user, org]
  );

  const reset = useCallback(() => {
    setState({
      streaming: false,
      streamedText: "",
      conversationHistory: [],
      error: null,
    });
  }, []);

  /** Seed the conversation with an existing history (e.g. a saved output). */
  const init = useCallback((messages: Message[]) => {
    setState({
      streaming: false,
      streamedText: "",
      conversationHistory: messages,
      error: null,
    });
  }, []);

  // Full output = completed conversation turns + currently streaming text
  const currentOutput =
    state.conversationHistory.length > 0
      ? state.conversationHistory[state.conversationHistory.length - 1]?.content ?? ""
      : "";

  return {
    streaming: state.streaming,
    streamedText: state.streamedText,
    conversationHistory: state.conversationHistory,
    currentOutput,
    error: state.error,
    run,
    saveOutput,
    reset,
    init,
  };
}
