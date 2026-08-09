import {
  Background,
  Controls,
  ConnectionMode,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeTypes,
  type Viewport,
} from "@xyflow/react";
import {
  Bell,
  Check,
  ChevronDown,
  Copy,
  FolderOpen,
  GitBranch,
  LoaderCircle,
  MoreHorizontal,
  PanelLeftOpen,
  PanelRightOpen,
  Play,
  Plus,
  Pencil,
  Save,
  Trash2,
  Workflow as WorkflowIcon,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ActivityEntry,
  AttentionRequest,
  ModelOption,
  Project,
  ServerEvent,
  SkillReference,
  WorkflowDefinition,
  WorkflowRun,
} from "@coding-workflows/contracts";
import { api, backendLabel, connectEvents, initializeSession } from "./api.js";
import { NodeInspector } from "./components/NodeInspector.js";
import { RunPanel } from "./components/RunPanel.js";
import { RunDialog } from "./components/RunDialog.js";
import { ResizeHandle } from "./components/ResizeHandle.js";
import { SkillNode, type SkillNodeData } from "./components/SkillNode.js";
import { SkillPalette } from "./components/SkillPalette.js";
import { useStoredValue } from "./useStoredValue.js";
import { inferConnectionHandles } from "./flow-layout.js";

type FlowNode = Node<SkillNodeData, "skill">;
const nodeTypes: NodeTypes = { skill: SkillNode };

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function createsCycle(edges: Edge[], source: string, target: string) {
  if (source === target) return true;
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  }
  const pending = [target];
  const visited = new Set<string>();
  while (pending.length) {
    const current = pending.pop();
    if (!current || visited.has(current)) continue;
    if (current === source) return true;
    visited.add(current);
    pending.push(...(outgoing.get(current) ?? []));
  }
  return false;
}

function notification(title: string, body: string) {
  if (document.hidden && Notification.permission === "granted") new Notification(title, { body });
}

export function App() {
  const [leftSidebarOpen, setLeftSidebarOpen] = useStoredValue("coding-workflows:left-sidebar-open", true, (value): value is boolean => typeof value === "boolean");
  const [rightSidebarOpen, setRightSidebarOpen] = useStoredValue("coding-workflows:right-sidebar-open", true, (value): value is boolean => typeof value === "boolean");
  const [leftSidebarWidth, setLeftSidebarWidth] = useStoredValue("coding-workflows:left-sidebar-width", 250, (value): value is number => typeof value === "number");
  const [rightSidebarWidth, setRightSidebarWidth] = useStoredValue("coding-workflows:right-sidebar-width", 292, (value): value is number => typeof value === "number");
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowDefinition[]>([]);
  const [workflow, setWorkflow] = useState<WorkflowDefinition | null>(null);
  const [skills, setSkills] = useState<SkillReference[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsVersion, setSkillsVersion] = useState(0);
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [runDialogWorkflow, setRunDialogWorkflow] = useState<WorkflowDefinition | null>(null);
  const [startingRun, setStartingRun] = useState(false);
  const [restartingNodeId, setRestartingNodeId] = useState<string | null>(null);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [activities, setActivities] = useState<ActivityEntry[]>([]);
  const [attention, setAttention] = useState<AttentionRequest[]>([]);
  const [error, setError] = useState<string | null>(null);
  const lastStatuses = useRef(new Map<string, WorkflowRun["status"]>());

  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? runs[0] ?? null;
  const selectedData = nodes.find((node) => node.id === selectedNodeId)?.data ?? null;
  const selectedRunNode = selectedNodeId
    ? selectedRun?.nodes.find((node) => node.nodeId === selectedNodeId) ?? null
    : null;
  const selectedRunNodeIndex = selectedRunNode
    ? selectedRun?.nodes.findIndex((node) => node.id === selectedRunNode.id) ?? -1
    : -1;
  const restartableRun = selectedRun ? ["failed", "canceled"].includes(selectedRun.status) : false;
  const incompleteEarlierNode = selectedRun && selectedRunNodeIndex > 0
    ? selectedRun.nodes.slice(0, selectedRunNodeIndex).find((node) => node.status !== "succeeded" || !node.handover)
    : undefined;

  const handleEvent = useCallback((event: ServerEvent) => {
    if (event.type === "snapshot") {
      setRuns(event.runs);
      setAttention(event.attention);
      return;
    }
    if (event.type === "run.updated") {
      setRuns((current) => [event.run, ...current.filter((run) => run.id !== event.run.id)]);
      setSelectedRunId((current) => current ?? event.run.id);
      const previous = lastStatuses.current.get(event.run.id);
      lastStatuses.current.set(event.run.id, event.run.status);
      if (previous && previous !== event.run.status && ["succeeded", "failed", "canceled"].includes(event.run.status)) {
        notification(`Workflow ${event.run.status}`, event.run.workflowName);
      }
      return;
    }
    if (event.type === "activity") {
      setActivities((current) => [...current, event.entry]);
      return;
    }
    if (event.type === "attention.requested") {
      setAttention((current) => [...current.filter((item) => item.requestId !== event.request.requestId), event.request]);
      notification(event.request.title, event.request.detail);
      return;
    }
    if (event.type === "attention.resolved") {
      setAttention((current) => current.filter((item) => String(item.requestId) !== String(event.requestId)));
      return;
    }
    if (event.type === "skills.changed") {
      setSkillsVersion((current) => current + 1);
    }
  }, []);

  useEffect(() => {
    let disconnect: () => void = () => {};
    let canceled = false;
    void initializeSession()
      .then(async (token) => {
        if (canceled) return;
        disconnect = connectEvents(token, handleEvent, setConnected);
        const initialProjects = await api.projects();
        if (canceled) {
          disconnect();
          return;
        }
        setProjects(initialProjects);
        if (initialProjects[0]) setProject(initialProjects[0]);
        void api.models().then(setModels).catch((caught) => setError(message(caught)));
        setReady(true);
      })
      .catch((caught) => {
        if (!canceled) setError(message(caught));
      });
    return () => {
      canceled = true;
      disconnect();
    };
  }, [handleEvent]);

  useEffect(() => {
    if (!project) return;
    setSkillsLoading(true);
    Promise.all([api.skills(project.id), api.workflows(project.id)])
      .then(([nextSkills, nextWorkflows]) => {
        setSkills(nextSkills);
        setWorkflows(nextWorkflows);
        setWorkflow((current) =>
          current?.projectId === project.id ? current : (nextWorkflows[0] ?? null),
        );
      })
      .catch((caught) => setError(message(caught)))
      .finally(() => setSkillsLoading(false));
  }, [project?.id, skillsVersion]);

  useEffect(() => {
    if (!workflow) {
      setNodes([]);
      setEdges([]);
      return;
    }
    setNodes(
      workflow.nodes.map((node) => ({
        id: node.id,
        type: "skill",
        position: node.position,
        data: {
          skill: node.skill,
          promptMode: node.promptMode,
          prompt: node.prompt,
          promptPlaceholder: node.promptPlaceholder,
          model: node.model ?? "",
          reasoningEffort: node.reasoningEffort ?? "",
        },
      })),
    );
    const positions = new Map(workflow.nodes.map((node) => [node.id, node.position]));
    setEdges(workflow.edges.map((edge) => {
      const inferred = inferConnectionHandles(
        positions.get(edge.source) ?? { x: 0, y: 0 },
        positions.get(edge.target) ?? { x: 0, y: 0 },
      );
      return {
        ...edge,
        sourceHandle: edge.sourceHandle ?? inferred.sourceHandle,
        targetHandle: edge.targetHandle ?? inferred.targetHandle,
        type: "smoothstep",
        markerEnd: { type: MarkerType.ArrowClosed },
      };
    }));
    setViewport(workflow.viewport);
    setSelectedNodeId(null);
    setDirty(false);
    void api.runs(workflow.id).then((nextRuns) => {
      setRuns(nextRuns);
      setSelectedRunId(nextRuns[0]?.id ?? null);
    });
  }, [workflow?.id]);

  const renderedNodes = useMemo(() => {
    const statusByNode = new Map(selectedRun?.nodes.map((node) => [node.nodeId, node.status]) ?? []);
    return nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        ...(statusByNode.get(node.id) ? { runStatus: statusByNode.get(node.id)! } : {}),
      },
    }));
  }, [nodes, selectedRun]);

  const onNodesChange = useCallback((changes: NodeChange<FlowNode>[]) => {
    setNodes((current) => applyNodeChanges(changes, current));
    if (changes.some((change) => change.type !== "select" && change.type !== "dimensions")) setDirty(true);
  }, []);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    setEdges((current) => applyEdgeChanges(changes, current));
    setDirty(true);
  }, []);
  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target || createsCycle(edges, connection.source, connection.target)) {
      setError("That connection would create a cycle.");
      return;
    }
    if (edges.some((edge) => edge.source === connection.source && edge.target === connection.target)) return;
    setEdges((current) => addEdge({ ...connection, type: "smoothstep", markerEnd: { type: MarkerType.ArrowClosed } }, current));
    setDirty(true);
  }, [edges]);

  const chooseProject = async () => {
    try {
      const chosen = await api.chooseProject();
      if (!chosen) return;
      setProjects((current) => [chosen, ...current.filter((item) => item.id !== chosen.id)]);
      setProject(chosen);
    } catch (caught) {
      setError(message(caught));
    }
  };

  const createWorkflow = async () => {
    if (!project) return;
    const name = window.prompt("Workflow name", "New coding workflow")?.trim();
    if (!name) return;
    try {
      const created = await api.createWorkflow(project.id, name);
      setWorkflows((current) => [created, ...current]);
      setWorkflow(created);
    } catch (caught) {
      setError(message(caught));
    }
  };

  const renameWorkflow = async () => {
    if (!workflow) return;
    const name = window.prompt("Rename workflow", workflow.name)?.trim();
    if (!name || name === workflow.name) return;
    try {
      const renamed = await api.saveWorkflow({ ...currentWorkflowPayload(), name });
      setWorkflow(renamed);
      setWorkflows((current) => current.map((item) => item.id === renamed.id ? renamed : item));
      setDirty(false);
    } catch (caught) {
      setError(message(caught));
    }
  };

  const duplicateWorkflow = async () => {
    if (!workflow || !project) return;
    const name = window.prompt("Duplicate workflow as", `${workflow.name} copy`)?.trim();
    if (!name) return;
    try {
      const created = await api.createWorkflow(project.id, name);
      const ids = new Map(nodes.map((node) => [node.id, crypto.randomUUID()]));
      const duplicate = await api.saveWorkflow({
        ...created,
        nodes: nodes.map((node) => ({
          id: ids.get(node.id)!,
          skill: node.data.skill,
          promptMode: node.data.promptMode,
          prompt: node.data.prompt,
          promptPlaceholder: node.data.promptPlaceholder,
          model: node.data.model,
          reasoningEffort: node.data.reasoningEffort,
          position: node.position,
        })),
        edges: edges.map((edge) => ({
          id: crypto.randomUUID(),
          source: ids.get(edge.source)!,
          target: ids.get(edge.target)!,
          sourceHandle: edge.sourceHandle,
          targetHandle: edge.targetHandle,
        })),
        viewport,
      });
      setWorkflows((current) => [duplicate, ...current]);
      setWorkflow(duplicate);
    } catch (caught) {
      setError(message(caught));
    }
  };

  const deleteWorkflow = async () => {
    if (!workflow || !window.confirm(`Delete “${workflow.name}”?`)) return;
    try {
      await api.deleteWorkflow(workflow.id);
      const remaining = workflows.filter((item) => item.id !== workflow.id);
      setWorkflows(remaining);
      setWorkflow(remaining[0] ?? null);
    } catch (caught) {
      setError(message(caught));
    }
  };

  const addSkill = (skill: SkillReference) => {
    const id = crypto.randomUUID();
    setNodes((current) => [
      ...current,
      {
        id,
        type: "skill",
        position: { x: 80 + current.length * 54, y: 90 + (current.length % 4) * 130 },
        data: {
          skill,
          promptMode: "automatic",
          prompt: `Use ${skill.name} to complete this workflow step.`,
          promptPlaceholder: "",
          model: "",
          reasoningEffort: "",
        },
      },
    ]);
    setSelectedNodeId(id);
    setDirty(true);
  };

  const updateSelectedNode = (patch: Partial<SkillNodeData>) => {
    if (!selectedNodeId) return;
    setNodes((current) => current.map((node) => node.id === selectedNodeId ? { ...node, data: { ...node.data, ...patch } } : node));
    setDirty(true);
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId) return;
    setNodes((current) => current.filter((node) => node.id !== selectedNodeId));
    setEdges((current) => current.filter((edge) => edge.source !== selectedNodeId && edge.target !== selectedNodeId));
    setSelectedNodeId(null);
    setDirty(true);
  };

  const currentWorkflowPayload = () => {
    if (!workflow) throw new Error("No workflow selected");
    return {
      ...workflow,
      nodes: nodes.map((node) => ({
        id: node.id,
        skill: node.data.skill,
        promptMode: node.data.promptMode,
        prompt: node.data.prompt,
        promptPlaceholder: node.data.promptPlaceholder,
        model: node.data.model,
        reasoningEffort: node.data.reasoningEffort,
        position: node.position,
      })),
      edges: edges.map(({ id, source, target, sourceHandle, targetHandle }) => ({ id, source, target, sourceHandle, targetHandle })),
      viewport,
    };
  };

  const saveWorkflow = async () => {
    if (!workflow) return null;
    setSaving(true);
    try {
      const saved = await api.saveWorkflow(currentWorkflowPayload());
      setWorkflow(saved);
      setWorkflows((current) => current.map((item) => item.id === saved.id ? saved : item));
      setDirty(false);
      return saved;
    } catch (caught) {
      setError(message(caught));
      return null;
    } finally {
      setSaving(false);
    }
  };

  const openRunDialog = async () => {
    const saved = dirty ? await saveWorkflow() : workflow;
    if (!saved) return;
    setRunDialogWorkflow(saved);
  };

  const startRun = async (options: { baseRef: string; branchName?: string }) => {
    if (!runDialogWorkflow) return;
    setStartingRun(true);
    try {
      const run = await api.startRun(
        runDialogWorkflow.id,
        options.baseRef,
        options.branchName,
      );
      setRuns((current) => (
        current.some((currentRun) => currentRun.id === run.id)
          ? current
          : [run, ...current]
      ));
      setSelectedRunId(run.id);
      setRunDialogWorkflow(null);
    } catch (caught) {
      setError(message(caught));
    } finally {
      setStartingRun(false);
    }
  };

  const loadActivities = (runId: string) => {
    void api.activities(runId).then((entries) => {
      setActivities((current) => [...current.filter((entry) => entry.runId !== runId), ...entries]);
    });
  };

  if (!ready) {
    return <main className="loading-screen"><LoaderCircle className="spin" /><span>Starting local workflow service…</span>{error && <p>{error}</p>}</main>;
  }

  return (
    <ReactFlowProvider>
      <div className="app-shell">
        <header className="topbar">
          <div className="brand"><span className="brand-mark"><img src="/logo.png" alt="" /></span><strong>Coding Workflows</strong></div>
          <div className="project-picker">
            <GitBranch size={14} />
            {project ? (
              <select value={project.id} onChange={(event) => setProject(projects.find((item) => item.id === event.target.value) ?? null)}>
                {projects.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.currentBranch ?? "detached"}</option>)}
              </select>
            ) : <span>No repository</span>}
            <button className="icon-button" onClick={() => void chooseProject()} title="Choose repository"><FolderOpen size={15} /></button>
          </div>
          <div className="workflow-picker">
            {workflow ? (
              <select value={workflow.id} onChange={(event) => setWorkflow(workflows.find((item) => item.id === event.target.value) ?? null)}>
                {workflows.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            ) : <span>No workflow</span>}
            <ChevronDown size={13} />
            <button className="icon-button" onClick={() => void createWorkflow()} disabled={!project} title="New workflow"><Plus size={15} /></button>
            <button className="icon-button" onClick={() => void renameWorkflow()} disabled={!workflow} title="Rename workflow"><Pencil size={14} /></button>
            <button className="icon-button" onClick={() => void duplicateWorkflow()} disabled={!workflow} title="Duplicate workflow"><Copy size={14} /></button>
            <button className="icon-button danger" onClick={() => void deleteWorkflow()} disabled={!workflow} title="Delete workflow"><Trash2 size={14} /></button>
          </div>
          <div className="topbar-actions">
            {!!runs.length && (
              <select className="run-picker" value={selectedRunId ?? ""} onChange={(event) => setSelectedRunId(event.target.value)} title="Run history">
                {runs.map((run) => <option key={run.id} value={run.id}>{run.status} · {new Date(run.createdAt).toLocaleString()}</option>)}
              </select>
            )}
            <button className="icon-button" title="Enable browser notifications" onClick={() => void Notification.requestPermission()}><Bell size={15} /></button>
            <span className={`connection ${connected ? "connected" : ""}`}>{connected ? <Wifi size={14} /> : <WifiOff size={14} />}{connected ? "Local" : "Reconnecting"}</span>
            <button className="secondary" disabled={!workflow || !dirty || saving} onClick={() => void saveWorkflow()}>{saving ? <LoaderCircle size={14} className="spin" /> : dirty ? <Save size={14} /> : <Check size={14} />} {dirty ? "Save" : "Saved"}</button>
            <button disabled={!workflow || !nodes.length || selectedRun?.status === "preparing"} onClick={() => void openRunDialog()}><Play size={14} /> Run</button>
          </div>
        </header>

        {!project ? (
          <main className="welcome">
            <div className="welcome-art"><img src="/logo.png" alt="" /></div>
            <span className="eyebrow">Local-first orchestration</span>
            <h1>Build clean-context coding workflows.</h1>
            <p>Choose a Git repository, arrange your {backendLabel()} skills, and run every step in its own thread and retained worktree.</p>
            <button onClick={() => void chooseProject()}><FolderOpen size={16} /> Choose repository</button>
          </main>
        ) : !workflow ? (
          <main className="welcome">
            <div className="welcome-art"><Plus size={38} /></div>
            <span className="eyebrow">First workflow</span>
            <h1>Start with an empty canvas.</h1>
            <p>Add skills from your system or this project, connect them into a DAG, and configure each step prompt.</p>
            <button onClick={() => void createWorkflow()}><Plus size={16} /> Create workflow</button>
          </main>
        ) : (
          <main
            className="workspace"
            style={{ gridTemplateColumns: `${leftSidebarOpen ? leftSidebarWidth : 0}px ${leftSidebarOpen ? 5 : 0}px minmax(0, 1fr) ${rightSidebarOpen ? 5 : 0}px ${rightSidebarOpen ? rightSidebarWidth : 0}px` }}
          >
            <SkillPalette hidden={!leftSidebarOpen} onCollapse={() => setLeftSidebarOpen(false)} skills={skills} loading={skillsLoading} onAdd={addSkill} onRefresh={() => {
              if (!project) return;
              setSkillsLoading(true);
              void api.skills(project.id, true).then(setSkills).catch((caught) => setError(message(caught))).finally(() => setSkillsLoading(false));
            }} />
            <ResizeHandle className="left-sidebar-resizer" orientation="horizontal" value={leftSidebarWidth} min={180} max={480} label="Resize skills sidebar" hidden={!leftSidebarOpen} onChange={setLeftSidebarWidth} />
            <section className="canvas-wrap">
              {!leftSidebarOpen && <button className="sidebar-restore sidebar-restore--left" onClick={() => setLeftSidebarOpen(true)} title="Show skills sidebar" aria-label="Show skills sidebar"><PanelLeftOpen size={16} /></button>}
              {!rightSidebarOpen && <button className="sidebar-restore sidebar-restore--right" onClick={() => setRightSidebarOpen(true)} title="Show step sidebar" aria-label="Show step sidebar"><PanelRightOpen size={16} /></button>}
              <ReactFlow
                connectionMode={ConnectionMode.Loose}
                nodes={renderedNodes}
                edges={edges}
                nodeTypes={nodeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                onNodeClick={(_, node) => setSelectedNodeId(node.id)}
                onPaneClick={() => setSelectedNodeId(null)}
                onMoveEnd={(_, nextViewport) => { setViewport(nextViewport); setDirty(true); }}
                defaultViewport={viewport}
                fitView={!nodes.length}
                minZoom={0.25}
                maxZoom={1.8}
                deleteKeyCode={["Backspace", "Delete"]}
              >
                <Background gap={22} size={1} color="rgba(230,236,218,.08)" />
                <Controls showInteractive={false} />
                <MiniMap pannable zoomable nodeColor="#bbc991" maskColor="rgba(10,12,10,.72)" />
              </ReactFlow>
              {!nodes.length && <div className="canvas-empty"><WorkflowIcon size={24} /><strong>Add your first skill</strong><span>Pick a skill from the library to place it on the canvas.</span></div>}
            </section>
            <ResizeHandle className="right-sidebar-resizer" orientation="horizontal" direction={-1} value={rightSidebarWidth} min={240} max={560} label="Resize step sidebar" hidden={!rightSidebarOpen} onChange={setRightSidebarWidth} />
            <NodeInspector
              hidden={!rightSidebarOpen}
              onCollapse={() => setRightSidebarOpen(false)}
              data={selectedData}
              models={models}
              runNode={selectedRunNode}
              restartable={restartableRun}
              restarting={restartingNodeId === selectedNodeId}
              restartDisabledReason={incompleteEarlierNode ? `Restart from ${incompleteEarlierNode.skillName} or an earlier incomplete step.` : null}
              onRestart={async () => {
                if (!selectedRun || !selectedNodeId) return;
                setRestartingNodeId(selectedNodeId);
                try {
                  const restarted = await api.restartRun(selectedRun.id, selectedNodeId);
                  setRuns((current) => [restarted, ...current.filter((run) => run.id !== restarted.id)]);
                  setSelectedRunId(restarted.id);
                } catch (caught) {
                  setError(message(caught));
                } finally {
                  setRestartingNodeId(null);
                }
              }}
              onChange={updateSelectedNode}
              onDelete={deleteSelectedNode}
            />
          </main>
        )}

        <RunPanel
          run={selectedRun}
          workflow={selectedRun?.workflowSnapshot ?? workflow}
          activities={activities}
          attention={attention}
          onLoadActivities={loadActivities}
          onOpenZed={async (runId) => {
            try {
              await api.openInZed(runId);
            } catch (caught) {
              setError(message(caught));
            }
          }}
          onPrompt={async (...args) => { await api.submitPrompt(...args); }}
          onSteer={async (...args) => { await api.steer(...args); }}
          onAnswer={async (...args) => { await api.answer(...args); }}
          onCancel={async (...args) => { await api.cancelRun(...args); }}
          onDelete={async (runId) => {
            try {
              const runToDelete = runs.find((run) => run.id === runId);
              const confirmation = runToDelete?.branchCreated === false
                ? "Delete this retained worktree and run history? The existing branch will be kept."
                : "Delete this retained worktree, branch, and run history?";
              if (!window.confirm(confirmation)) return;
              try {
                await api.deleteRun(runId);
              } catch (caught) {
                if (!message(caught).includes("uncommitted changes") || !window.confirm("This worktree has uncommitted changes. Permanently delete it anyway?")) throw caught;
                await api.deleteRun(runId, true);
              }
              setRuns((current) => current.filter((run) => run.id !== runId));
              setSelectedRunId(null);
            } catch (caught) {
              setError(message(caught));
            }
          }}
        />

        <RunDialog
          open={Boolean(runDialogWorkflow)}
          workflowName={runDialogWorkflow?.name ?? "workflow"}
          defaultBaseRef={project?.currentBranch ?? "HEAD"}
          busy={startingRun}
          onCancel={() => setRunDialogWorkflow(null)}
          onRun={startRun}
        />

        {error && <div className="error-toast"><span>{error}</span><button className="icon-button" onClick={() => setError(null)}><MoreHorizontal size={16} /></button></div>}
      </div>
    </ReactFlowProvider>
  );
}
