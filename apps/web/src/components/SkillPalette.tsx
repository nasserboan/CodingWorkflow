import { PanelLeftClose, Plus, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { SkillReference } from "@coding-workflows/contracts";

type Props = {
  skills: SkillReference[];
  loading: boolean;
  onAdd: (skill: SkillReference) => void;
  onRefresh: () => void;
  hidden?: boolean;
  onCollapse: () => void;
};

export function SkillPalette({ skills, loading, onAdd, onRefresh, hidden, onCollapse }: Props) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = query.toLowerCase();
    return skills.filter(
      (skill) =>
        skill.enabled &&
        (!needle ||
          skill.name.toLowerCase().includes(needle) ||
          skill.description.toLowerCase().includes(needle)),
    );
  }, [query, skills]);

  return (
    <aside className="panel skill-palette" hidden={hidden}>
      <div className="panel-heading">
        <div>
          <span className="eyebrow">Library</span>
          <h2>Skills</h2>
        </div>
        <div className="panel-heading__actions">
          <button className="icon-button" onClick={onRefresh} title="Refresh skills" disabled={loading}>
            <RefreshCw size={15} className={loading ? "spin" : ""} />
          </button>
          <button className="icon-button" onClick={onCollapse} title="Hide skills sidebar" aria-label="Hide skills sidebar"><PanelLeftClose size={15} /></button>
        </div>
      </div>
      <label className="search-field">
        <Search size={14} />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a skill" />
      </label>
      <div className="skill-list">
        {filtered.map((skill) => (
          <button key={skill.path} className="skill-card" onClick={() => onAdd(skill)}>
            <div>
              <strong>{skill.displayName ?? skill.name}</strong>
              <span className={`scope scope-${skill.scope ?? "system"}`}>{skill.scope ?? "system"}</span>
            </div>
            <p>{skill.description || "No description"}</p>
            <Plus size={15} />
          </button>
        ))}
        {!loading && !filtered.length && <p className="empty-copy">No matching enabled skills.</p>}
      </div>
    </aside>
  );
}
