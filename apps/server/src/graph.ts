import type { WorkflowDefinition, WorkflowNode } from "@coding-workflows/contracts";

export function validateAndOrder(workflow: WorkflowDefinition): WorkflowNode[] {
  const nodes = new Map(workflow.nodes.map((node) => [node.id, node]));
  if (nodes.size !== workflow.nodes.length) throw new Error("Workflow contains duplicate node IDs");

  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const node of workflow.nodes) {
    incoming.set(node.id, 0);
    outgoing.set(node.id, []);
  }
  for (const edge of workflow.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) {
      throw new Error(`Edge ${edge.id} references a missing node`);
    }
    if (edge.source === edge.target) throw new Error("A node cannot connect to itself");
    outgoing.get(edge.source)?.push(edge.target);
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
  }

  const compare = (left: WorkflowNode, right: WorkflowNode) =>
    left.position.x - right.position.x ||
    left.position.y - right.position.y ||
    left.id.localeCompare(right.id);
  const ready = workflow.nodes.filter((node) => incoming.get(node.id) === 0).sort(compare);
  const ordered: WorkflowNode[] = [];

  while (ready.length) {
    const node = ready.shift();
    if (!node) break;
    ordered.push(node);
    for (const target of outgoing.get(node.id) ?? []) {
      const remaining = (incoming.get(target) ?? 0) - 1;
      incoming.set(target, remaining);
      if (remaining === 0) {
        const targetNode = nodes.get(target);
        if (targetNode) {
          ready.push(targetNode);
          ready.sort(compare);
        }
      }
    }
  }

  if (ordered.length !== workflow.nodes.length) {
    throw new Error("Workflow must be acyclic");
  }
  return ordered;
}

export function predecessorIds(workflow: WorkflowDefinition, nodeId: string) {
  return workflow.edges.filter((edge) => edge.target === nodeId).map((edge) => edge.source);
}
