import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Bot, MessageSquareText, Play } from "lucide-react";
import type { PromptMode, SkillReference } from "@coding-workflows/contracts";
import { backendLabel } from "../api.js";

export type SkillNodeData = {
  skill: SkillReference;
  promptMode: PromptMode;
  prompt: string;
  promptPlaceholder: string;
  model: string;
  reasoningEffort: string;
  selected?: boolean;
  runStatus?: string;
};

export function SkillNode({ data, isConnectable }: NodeProps) {
  const value = data as unknown as SkillNodeData;
  return (
    <div className={`skill-node ${value.runStatus ? `status-${value.runStatus}` : ""}`}>
      <Handle id="left" type="source" position={Position.Left} isConnectable={isConnectable} />
      <Handle id="top" type="source" position={Position.Top} isConnectable={isConnectable} />
      <div className="skill-node__topline">
        <span className="skill-node__icon"><Bot size={15} /></span>
        <span>{value.skill.displayName ?? value.skill.name}</span>
      </div>
      <p>{value.skill.description || `${backendLabel()} skill`}</p>
      <div className="skill-node__meta">
        {value.promptMode === "manual" ? <MessageSquareText size={13} /> : <Play size={13} />}
        <span>{value.promptMode === "manual" ? "Wait for prompt" : "Automatic"}</span>
        {value.runStatus && <span className="status-pill">{value.runStatus.replace("_", " ")}</span>}
      </div>
      <Handle id="right" type="source" position={Position.Right} isConnectable={isConnectable} />
      <Handle id="bottom" type="source" position={Position.Bottom} isConnectable={isConnectable} />
    </div>
  );
}
