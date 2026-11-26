import { createContext, useContext, type ReactNode } from "react";
import { Handle, NodeResizer, Position, type NodeProps, type NodeTypes } from "@xyflow/react";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { CreativeFlowNode, CreativeNodeData } from "@/lib/creative-canvas/react-flow-adapter";
import type { CreativeNodeType } from "@/lib/creative-canvas/types";

const TYPE_LABELS: Record<CreativeNodeType, string> = {
  text: "Text block", image: "Image", reference: "Reference", brand_context: "Brand context",
  creative_direction: "Creative direction", palette: "Color palette", typography: "Typography",
  conversation: "AI conversation", decision: "Decision", export_frame: "Export frame", generation: "Generation",
  video: "Video clip", character: "Character", creator_profile: "Creator profile", ugc_brief: "UGC brief", hook_bank: "Hook bank", ugc_script: "Script",
  talking_points: "Talking points", shot_list: "Shot list", storyboard: "Storyboard", raw_footage: "Raw footage",
  transcript: "Transcript", claim_disclosure: "Claims & disclosure", platform_adaptation: "Platform adaptation",
  performance_result: "Performance", usage_rights: "Usage rights",
};

const NodeActions = createContext<{
  updateNodeData: (id: string, values: Partial<CreativeNodeData>) => void;
  fitNodeToAsset: (id: string, width: number, height: number) => void;
}>({ updateNodeData: () => undefined, fitNodeToAsset: () => undefined });

export function CreativeNodeActionsProvider({ children, updateNodeData, fitNodeToAsset = () => undefined }: { children: ReactNode; updateNodeData: (id: string, values: Partial<CreativeNodeData>) => void; fitNodeToAsset?: (id: string, width: number, height: number) => void }) {
  return <NodeActions.Provider value={{ updateNodeData, fitNodeToAsset }}>{children}</NodeActions.Provider>;
}

function CreativeNodeCard({ id, data, selected }: NodeProps<CreativeFlowNode>) {
  const { updateNodeData, fitNodeToAsset } = useContext(NodeActions);
  const label = TYPE_LABELS[data.nodeType];
  return (
    <>
      <NodeResizer color="#CB2039" isVisible={selected} minWidth={190} minHeight={145} />
      <Handle type="target" position={Position.Left} className="creative-flow-handle" />
      <article className={`creative-shape creative-shape--${data.nodeType}`} style={{ borderColor: data.accent }}>
        <header className="creative-shape__header">
          <span className="creative-shape__kind">{label}</span>
          {data.status !== "draft" && <span className="creative-shape__status">{data.status.replace(/_/g, " ")}</span>}
        </header>
        {data.nodeType === "video" ? (
          data.assetUrl ? (
            // nodrag: the player's controls take the pointer instead of moving the card.
            <video src={data.assetUrl} controls playsInline preload="metadata" aria-label={data.title} className="creative-shape__image nodrag nowheel" onLoadedMetadata={(event) => fitNodeToAsset(id, event.currentTarget.videoWidth, event.currentTarget.videoHeight)} />
          ) : data.status === "failed" ? (
            <div className="creative-shape__rendering creative-shape__rendering--failed" role="status"><AlertTriangle size={18} /><strong>The clip was not made</strong><span>The reason is in the notes below.</span></div>
          ) : (
            <div className="creative-shape__rendering" role="status"><Loader2 size={18} className="animate-spin" /><strong>Rendering at fal</strong><span>Usually 2 to 6 minutes. You can keep working; the clip appears here when it is ready.</span></div>
          )
        ) : data.assetUrl && <img src={data.assetUrl} alt={data.title} className="creative-shape__image" draggable={false} onLoad={(event) => fitNodeToAsset(id, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} />}
        {data.nodeType === "palette" && <div className="creative-shape__swatch" style={{ background: data.accent }}><button type="button" className="nodrag" aria-label={`Copy ${data.accent}`} onClick={() => void navigator.clipboard.writeText(data.accent)}>{data.accent}</button></div>}
        <input aria-label={`${label} title`} className="creative-shape__title nodrag nowheel" value={data.title} onChange={(event) => updateNodeData(id, { title: event.target.value })} />
        <textarea aria-label={`${label} content`} className="creative-shape__body nodrag nowheel" value={data.body} placeholder={data.nodeType === "reference" ? "Reference notes…" : data.nodeType === "character" ? "Voice and accent, personality, how they move, what never changes…" : "Add strategic context…"} onChange={(event) => updateNodeData(id, { body: event.target.value })} />
        {(data.nodeType === "reference" || data.nodeType === "image" || data.nodeType === "character") && <label className="creative-shape__context nodrag"><input type="checkbox" checked={data.includeInContext} onChange={(event) => updateNodeData(id, { includeInContext: event.target.checked })} />Include in AI context</label>}
      </article>
      <Handle type="source" position={Position.Right} className="creative-flow-handle" />
    </>
  );
}

export const creativeNodeTypes: NodeTypes = {
  text: CreativeNodeCard,
  image: CreativeNodeCard,
  reference: CreativeNodeCard,
  brand_context: CreativeNodeCard,
  creative_direction: CreativeNodeCard,
  palette: CreativeNodeCard,
  typography: CreativeNodeCard,
  conversation: CreativeNodeCard,
  decision: CreativeNodeCard,
  generation: CreativeNodeCard,
  video: CreativeNodeCard,
  character: CreativeNodeCard,
  export_frame: CreativeNodeCard,
  creator_profile: CreativeNodeCard,
  ugc_brief: CreativeNodeCard,
  hook_bank: CreativeNodeCard,
  ugc_script: CreativeNodeCard,
  talking_points: CreativeNodeCard,
  shot_list: CreativeNodeCard,
  storyboard: CreativeNodeCard,
  raw_footage: CreativeNodeCard,
  transcript: CreativeNodeCard,
  claim_disclosure: CreativeNodeCard,
  platform_adaptation: CreativeNodeCard,
  performance_result: CreativeNodeCard,
  usage_rights: CreativeNodeCard,
};
