import { useState, useRef, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { MarkdownContent } from "@/components/ui/markdown-content";
import {
  Send, Copy, Save, RotateCcw, AlertCircle, Loader2, ChevronLeft, ChevronRight, CircleCheck, TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useSkillRunner } from "@/hooks/useSkillRunner";
import { useBossFiles } from "@/hooks/useBossFiles";
import { useReferenceChoice } from "@/hooks/useProjectReferences";
import { useProjects } from "@/hooks/useProjects";
import { AttachButton, FileDrop, FileTiles } from "@/components/boss/BossFiles";
import ReferenceBar from "@/components/boss/ReferenceBar";
import { useSaveSkillOutput } from "@/hooks/useSkillOutputs";
import { useOrg } from "@/hooks/useOrg";
import { useAuth } from "@/hooks/useAuth";
import { type Skill, SKILL_CATEGORIES } from "@/data/skills";
import { useLanguage } from "@/hooks/useLanguage";
import {
  localizeContextField,
  localizeSkill,
  translateSkillCategory,
  translateSkillOption,
} from "@/data/skillTranslations";
import type { Project } from "@/integrations/supabase/types";
import { cn } from "@/lib/utils";
import SaveOutputDialog from "./SaveOutputDialog";
import SkillIcon from "./SkillIcon";
import { MAX_FILES } from "../../../supabase/functions/_shared/boss-file-rules.ts";
import { useToast } from "@/hooks/use-toast";

interface SkillRunnerProps {
  skill: Skill;
}

export default function SkillRunner({ skill }: SkillRunnerProps) {
  const { toast } = useToast();
  const { language, t } = useLanguage();
  const { data: projects = [] } = useProjects();
  const { org } = useOrg();
  const { user } = useAuth();
  const saveOutput = useSaveSkillOutput();

  const [selectedProjectId, setSelectedProjectId] = useState<string>("none");
  const [followUp, setFollowUp] = useState("");
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [outputToSave, setOutputToSave] = useState("");
  const [inputDataToSave, setInputDataToSave] = useState<Record<string, string>>({});
  // A phone has room for one of the two panels: the form, then the result.
  // Wider screens show both side by side and ignore this.
  const [mobilePane, setMobilePane] = useState<"form" | "output">("form");

  const outputRef = useRef<HTMLDivElement>(null);
  const { streaming, streamedText, conversationHistory, error, run, reset } = useSkillRunner();
  const localizedSkill = localizeSkill(skill, language);

  // Build dynamic Zod schema from contextFields
  const schemaShape: Record<string, z.ZodTypeAny> = {};
  for (const field of skill.contextFields) {
    const localizedField = localizeContextField(skill, field, language);
    let schema: z.ZodTypeAny = z.string();
    if (field.required) {
      schema = z.string().min(1, t("skills.required", { label: localizedField.label }));
    } else {
      schema = z.string().optional();
    }
    schemaShape[field.key] = schema;
  }
  const formSchema = z.object(schemaShape);

  const form = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: Object.fromEntries(skill.contextFields.map((f) => [f.key, ""])),
  });

  const selectedProject: Project | undefined = projects.find(
    (p) => p.id === selectedProjectId
  );
  const selectedBranchId = selectedProject?.branch_id ?? null;
  const attached = useBossFiles();
  const choice = useReferenceChoice(selectedProject?.id);

  /** Runs with what is attached, and gives it back if BOSS did not answer. */
  const send = async (message: string) => {
    const files = attached.files;
    attached.setFiles([]);
    const answered = await run(message, skill, getMarketingContext(), selectedBranchId, {
      files, projectId: selectedProject?.id, referenceIds: choice.ids,
    });
    if (!answered) attached.setFiles((added) => [...files, ...added].slice(0, MAX_FILES));
    return answered;
  };

  // Auto-scroll output
  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [streamedText, conversationHistory]);

  const getMarketingContext = (): Record<string, unknown> | undefined => {
    if (!selectedProject || !selectedProject.context_complete) return undefined;
    return selectedProject.marketing_context as Record<string, unknown>;
  };

  const buildUserMessage = (formValues: Record<string, unknown>): string => {
    const lines: string[] = [];
    for (const field of skill.contextFields) {
      const value = formValues[field.key];
      if (value) {
        const localizedField = localizeContextField(skill, field, language);
        const valueText = translateSkillOption(String(value), language);
        lines.push(`**${localizedField.label}:** ${valueText}`);
      }
    }
    return lines.join("\n");
  };

  const onSubmit = async (values: Record<string, unknown>) => {
    const stringValues: Record<string, string> = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, String(v ?? "")])
    );
    const message = buildUserMessage(values);
    setInputDataToSave(stringValues);
    setMobilePane("output");
    await send(message);
  };

  const handleNewRun = () => {
    reset();
    attached.setFiles([]);
    setMobilePane("form");
  };

  const handleFollowUp = async () => {
    if (!followUp.trim() || streaming || attached.preparing) return;
    const message = followUp.trim();
    setFollowUp("");
    if (!(await send(message))) setFollowUp((typed) => typed || message);
  };

  const handleCopy = () => {
    const lastAssistantMsg = [...conversationHistory]
      .reverse()
      .find((m) => m.role === "assistant");
    const text = lastAssistantMsg?.content ?? streamedText;
    if (!text) return;
    navigator.clipboard.writeText(text);
    toast({ description: t("skills.copied") });
  };

  const handleSaveClick = () => {
    const lastAssistantMsg = [...conversationHistory]
      .reverse()
      .find((m) => m.role === "assistant");
    const text = lastAssistantMsg?.content ?? streamedText;
    if (!text) return;
    setOutputToSave(text);
    setShowSaveDialog(true);
  };

  const handleSave = async (title: string) => {
    if (!org || !user) return;
    await saveOutput.mutateAsync({
      org_id: org.id,
      branch_id: selectedBranchId,
      project_id: selectedProjectId !== "none" ? selectedProjectId : null,
      user_id: user.id,
      skill_id: skill.id,
      skill_name: skill.name,
      input_data: inputDataToSave,
      output_text: outputToSave,
      title: title || null,
      is_starred: false,
    });
    setShowSaveDialog(false);
    toast({ description: t("skills.outputSaved") });
  };

  const hasOutput = conversationHistory.length > 0 || streaming;

  return (
    <FileDrop onFiles={attached.add} disabled={streaming} className="flex flex-col lg:flex-row h-full min-h-0 gap-0">
      {/* ── Left Panel: Context Form ─────────────────────────────────────── */}
      {/* On a phone the form takes the whole screen, so the Run button is not
          buried in a strip at the top; the result replaces it once it starts. */}
      <div
        className={cn(
          "w-full flex-1 min-h-0 lg:flex-none lg:w-80 xl:w-96 shrink-0 lg:border-r border-border overflow-y-auto bg-muted/30",
          mobilePane === "form" ? "block" : "hidden lg:block",
        )}
      >
        <div className="px-3 sm:px-4 pt-3 sm:pt-4 space-y-4">
          {hasOutput && (
            <button
              type="button"
              onClick={() => setMobilePane("output")}
              className="lg:hidden flex w-full items-center justify-between rounded-lg border border-border bg-background px-3 py-2.5 text-sm font-medium"
            >
              {t("skills.viewResult")}
              <ChevronRight size={16} className="text-muted-foreground" />
            </button>
          )}

          {/* Skill header */}
          <div>
            <div className="flex items-center gap-2 mb-1">
              <SkillIcon skill={skill} size="md" />
              <h2 className="text-base font-semibold">{localizedSkill.name}</h2>
            </div>
            <Badge
              variant="outline"
              className={cn("text-[10px]", SKILL_CATEGORIES[skill.category].color)}
            >
              {translateSkillCategory(skill.category, language) ?? SKILL_CATEGORIES[skill.category].label}
            </Badge>
            <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
              {localizedSkill.description}
            </p>
          </div>

          {/* Project selector */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">{t("skills.projectOptional")}</Label>
            <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue placeholder={t("skills.selectProject")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t("skills.noProject")}</SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    <span className="flex items-center gap-1.5">
                      {p.context_complete ? (
                        <CircleCheck size={13} className="shrink-0 text-green-600" aria-label={t("skills.contextWillBeUsed")} />
                      ) : (
                        <TriangleAlert size={13} className="shrink-0 text-amber-500" aria-label={t("skills.noMarketingContext")} />
                      )}
                      {p.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedProject && !selectedProject.context_complete && (
              <p className="text-[11px] text-amber-600 flex items-center gap-1">
                <AlertCircle size={11} />
                {t("skills.noMarketingContext")}
              </p>
            )}
            {selectedProject?.context_complete && (
              <p className="text-[11px] text-green-600">
                {t("skills.contextWillBeUsed")}
              </p>
            )}
            {selectedProject && <ReferenceBar projectId={selectedProject.id} choice={choice} className="pt-1" />}
          </div>

          {/* Context form fields */}
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3">
            {skill.contextFields.map((field) => {
              const localizedField = localizeContextField(skill, field, language);
              return (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={field.key} className="text-xs font-medium">
                  {localizedField.label}
                  {field.required && <span className="text-destructive ml-0.5">*</span>}
                </Label>

                {/* Text boxes keep the inputs' own 16px on phones: below that,
                    iPhones zoom the page in on focus and push it off screen. */}
                {field.type === "textarea" ? (
                  <Textarea
                    id={field.key}
                    placeholder={localizedField.placeholder}
                    rows={3}
                    className="resize-none"
                    {...form.register(field.key)}
                  />
                ) : field.type === "select" ? (
                  <Select
                    onValueChange={(v) => form.setValue(field.key, v)}
                    defaultValue=""
                  >
                    <SelectTrigger className="h-10 md:h-9 text-sm">
                      <SelectValue placeholder={t("skills.selectPlaceholder")} />
                    </SelectTrigger>
                    <SelectContent>
                      {field.options?.map((opt) => (
                        <SelectItem key={opt} value={opt}>
                          {translateSkillOption(opt, language)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={field.key}
                    type={field.type}
                    placeholder={localizedField.placeholder}
                    className="h-10 md:h-9"
                    {...form.register(field.key)}
                  />
                )}

                {form.formState.errors[field.key] && (
                  <p className="text-[11px] text-destructive">
                    {String(form.formState.errors[field.key]?.message)}
                  </p>
                )}
              </div>
            );
            })}

            <div className="space-y-1.5">
              <Label className="text-xs font-medium">{t("boss.photosOptional")}</Label>
              <AttachButton label={t("boss.attach")} onFiles={attached.add} preparing={attached.preparing} disabled={streaming || attached.full} className="w-full" />
              <FileTiles files={attached.files} onRemove={attached.remove} />
              <p className="text-[11px] text-muted-foreground">{t("boss.photosHelp")}</p>
            </div>

            {/* Pinned to the bottom of the panel, so a long form never hides it. */}
            <div className="sticky bottom-0 -mx-3 sm:-mx-4 border-t border-border bg-background/95 px-3 sm:px-4 py-3 backdrop-blur">
              <Button
                type="submit"
                className="w-full h-11 md:h-10"
                disabled={streaming || attached.preparing}
              >
                {streaming ? (
                  <>
                    <Loader2 size={14} className="mr-2 animate-spin" />
                    {t("skills.running")}
                  </>
                ) : (
                  <>
                    <Send size={14} className="mr-2" />
                    {t("skills.run")}
                  </>
                )}
              </Button>
            </div>
          </form>
        </div>
      </div>

      {/* ── Right Panel: Output ──────────────────────────────────────────── */}
      <div className={cn("flex-1 flex-col min-h-0", mobilePane === "output" ? "flex" : "hidden lg:flex")}>
        <button
          type="button"
          onClick={() => setMobilePane("form")}
          className="lg:hidden shrink-0 flex items-center gap-1 border-b border-border px-3 py-2.5 text-sm font-medium text-muted-foreground"
        >
          <ChevronLeft size={16} />
          {t("skills.editInputs")}
        </button>
        {!hasOutput ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <SkillIcon skill={skill} size="lg" className="mb-4" />
            <p className="text-muted-foreground text-sm max-w-sm">
              {t("skills.emptyState", {
                action: t("skills.run"),
                skill: localizedSkill.name.toLowerCase(),
              })}
            </p>
          </div>
        ) : (
          <>
            {/* Conversation history */}
            <ScrollArea className="flex-1">
              <div ref={outputRef} className="px-2 sm:px-4 py-3 sm:py-4 space-y-4">
                {conversationHistory.map((msg, i) => (
                  <div key={i} className={cn("flex", msg.role === "user" ? "justify-end" : "justify-start")}>
                    {msg.role === "user" ? (
                      <div className="flex max-w-[90%] flex-col items-end gap-1.5 sm:max-w-[80%]">
                      <FileTiles files={msg.files ?? []} className="justify-end" />
                      <div className="bg-primary text-primary-foreground rounded-xl px-4 py-2.5 text-sm whitespace-pre-wrap shadow-sm">
                        {/* The form sends "**Label:** value" lines; show the labels bold, not starred. */}
                        {msg.content.split(/\*\*(.+?)\*\*/g).map((part, j) =>
                          j % 2 === 1 ? <strong key={j} className="font-semibold">{part}</strong> : part,
                        )}
                      </div>
                      </div>
                    ) : (
                      <div className="bg-card border border-border rounded-xl px-5 py-4 max-w-[92%] shadow-sm w-full">
                        <MarkdownContent>{msg.content}</MarkdownContent>
                      </div>
                    )}
                  </div>
                ))}

                {/* Streaming */}
                {streaming && streamedText && (
                  <div className="flex justify-start">
                    <div className="bg-card border border-border rounded-xl px-5 py-4 max-w-[92%] shadow-sm w-full">
                      <MarkdownContent>{streamedText}</MarkdownContent>
                      <span className="inline-block w-1.5 h-4 bg-primary animate-pulse ml-0.5 align-middle mt-1" />
                    </div>
                  </div>
                )}

                {streaming && !streamedText && (
                  <div className="flex justify-start">
                    <div className="bg-muted rounded-lg px-4 py-3">
                      <Loader2 size={16} className="animate-spin text-muted-foreground" />
                    </div>
                  </div>
                )}

                {error && (
                  <div className="bg-destructive/10 text-destructive rounded-lg px-4 py-3 text-sm flex items-center gap-2">
                    <AlertCircle size={14} />
                    {error}
                  </div>
                )}
              </div>
            </ScrollArea>

            {/* Toolbar */}
            <div className="border-t bg-background p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCopy}
                  disabled={conversationHistory.length === 0}
                  className="h-8 text-xs"
                >
                  <Copy size={12} className="mr-1.5" />
                  {t("common.copy")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSaveClick}
                  disabled={conversationHistory.length === 0}
                  className="h-8 text-xs"
                >
                  <Save size={12} className="mr-1.5" />
                  {t("common.save")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleNewRun}
                  className="h-8 text-xs ml-auto text-muted-foreground"
                >
                  <RotateCcw size={12} className="mr-1.5" />
                  {t("skills.newRun")}
                </Button>
              </div>

              {/* Follow-up input */}
              {/* Send sits beside the box at every width; stacked under it on a
                  phone, it ended up below the bottom of the screen. */}
              {conversationHistory.length > 0 && <FileTiles files={attached.files} onRemove={attached.remove} />}
              {conversationHistory.length > 0 && (
                <div className="flex items-end gap-2">
                  <AttachButton onFiles={attached.add} preparing={attached.preparing} disabled={streaming || attached.full} />
                  <Textarea
                    value={followUp}
                    onChange={(e) => setFollowUp(e.target.value)}
                    placeholder={t("skills.followUpPlaceholder")}
                    rows={2}
                    className="min-h-[44px] max-h-40 resize-none flex-1"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        handleFollowUp();
                      }
                    }}
                  />
                  <Button
                    size="icon"
                    onClick={handleFollowUp}
                    disabled={!followUp.trim() || streaming || attached.preparing}
                    aria-label={t("skills.sendFollowUp")}
                    className="shrink-0 h-11 w-11 md:h-9 md:w-9"
                  >
                    <Send size={15} />
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <SaveOutputDialog
        open={showSaveDialog}
        onClose={() => setShowSaveDialog(false)}
        onSave={handleSave}
        defaultTitle={`${localizedSkill.name} - ${new Date().toLocaleDateString()}`}
        saving={saveOutput.isPending}
      />
    </FileDrop>
  );
}
