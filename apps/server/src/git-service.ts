import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import {
  access,
  lstat,
  mkdir,
  readFile,
  readlink,
  realpath,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { Project } from "@coding-workflows/contracts";

const execFileAsync = promisify(execFile);

export type WorkspaceInfo = {
  workspacePath: string;
  branchName: string;
  branchCreated: boolean;
  linkedPaths: string[];
  warnings: string[];
};

type Snapshot = Map<string, string>;

async function git(cwd: string, args: string[]) {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  return stdout.trim();
}

function isInside(root: string, candidate: string) {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== "..");
}

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

function timestamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function isAllowedIgnoredPath(relativePath: string) {
  const normalized = relativePath.replace(/\/$/, "");
  const name = basename(normalized);
  if (name === "node_modules" || name === ".venv" || name === "venv") return true;
  if (name === ".pnpm-store") return true;
  if (name === "cache" && basename(dirname(normalized)) === ".yarn") return true;
  if (name === ".env" || name.startsWith(".env.")) {
    return !/\.(example|sample|template)$/i.test(name);
  }
  return false;
}

function gitIgnoreLiteral(relativePath: string) {
  const escaped = relativePath
    .replace(/\\/g, "\\\\")
    .replace(/([*?\[\]])/g, "\\$1")
    .replace(/ /g, "\\ ")
    .replace(/^([#!])/, "\\$1");
  return `/${escaped}`;
}

export class GitService {
  constructor(private readonly workspacesRoot: string) {}

  async chooseRepository(): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync("osascript", [
        "-e",
        'POSIX path of (choose folder with prompt "Choose a Git repository")',
      ]);
      return stdout.trim().replace(/\/$/, "") || null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("User canceled")) return null;
      throw error;
    }
  }

  async inspectRepository(inputPath: string): Promise<Project> {
    const input = resolve(inputPath);
    const root = await git(input, ["rev-parse", "--show-toplevel"]);
    const canonicalRoot = await realpath(root);
    const branchRaw = await git(canonicalRoot, ["branch", "--show-current"]);
    const dirty = Boolean(await git(canonicalRoot, ["status", "--porcelain"]));
    const now = new Date().toISOString();
    const id = createHash("sha256").update(canonicalRoot).digest("hex").slice(0, 16);
    return {
      id,
      name: basename(canonicalRoot),
      rootPath: canonicalRoot,
      currentBranch: branchRaw || null,
      dirty,
      createdAt: now,
      lastOpenedAt: now,
    };
  }

  async defaultBaseRef(rootPath: string) {
    const branch = await git(rootPath, ["branch", "--show-current"]);
    return branch || "HEAD";
  }

  async prepareWorkspace(args: {
    project: Project;
    workflowName: string;
    runId: string;
    baseRef: string;
    requestedBranchName?: string;
  }): Promise<WorkspaceInfo> {
    const { project, workflowName, runId, baseRef } = args;

    const repoSlug = slug(project.name) || "repository";
    const runSlug = runId.slice(0, 8);
    const branchName =
      args.requestedBranchName?.trim() ||
      `workflow/${slug(workflowName) || "run"}/${timestamp()}-${runSlug}`;
    try {
      await git(project.rootPath, ["check-ref-format", "--branch", branchName]);
    } catch {
      throw new Error(`Invalid Git branch name: ${branchName}`);
    }
    let branchExists = true;
    try {
      await git(project.rootPath, ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`]);
    } catch {
      branchExists = false;
    }
    if (!branchExists) await git(project.rootPath, ["rev-parse", "--verify", `${baseRef}^{commit}`]);
    const workspacePath = join(this.workspacesRoot, repoSlug, runId);
    await mkdir(dirname(workspacePath), { recursive: true });
    await git(
      project.rootPath,
      branchExists
        ? ["worktree", "add", "--force", workspacePath, branchName]
        : ["worktree", "add", "-b", branchName, workspacePath, baseRef],
    );

    const warnings: string[] = [];
    if (branchExists) warnings.push(`Using existing branch ${branchName}; deleting the run will keep the branch.`);
    if (project.dirty) {
      warnings.push(
        "The primary checkout has uncommitted changes; this run starts from committed HEAD only.",
      );
    }
    const linkedPaths = await this.linkIgnoredPaths(project.rootPath, workspacePath, warnings);
    await this.configureWorkspaceExcludes(workspacePath, linkedPaths);
    return { workspacePath, branchName, branchCreated: !branchExists, linkedPaths, warnings };
  }

  async repairWorkspaceExcludes(workspacePath: string) {
    const output = await git(workspacePath, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
    const candidates = output
      .split("\0")
      .filter((entry) => entry.startsWith("?? "))
      .map((entry) => entry.slice(3))
      .filter(isAllowedIgnoredPath);
    const linkedPaths: string[] = [];
    for (const relativePath of candidates) {
      try {
        if ((await lstat(join(workspacePath, relativePath))).isSymbolicLink()) linkedPaths.push(relativePath);
      } catch {
        // The worktree may change while startup repair is running.
      }
    }
    await this.configureWorkspaceExcludes(workspacePath, linkedPaths);
    return linkedPaths;
  }

  private async configureWorkspaceExcludes(workspacePath: string, linkedPaths: string[]) {
    if (!linkedPaths.length) return;
    await git(workspacePath, ["config", "extensions.worktreeConfig", "true"]);
    const worktreeGitDir = await git(workspacePath, ["rev-parse", "--absolute-git-dir"]);
    const excludePath = join(worktreeGitDir, "coding-workflows-exclude");
    await writeFile(excludePath, `${linkedPaths.map(gitIgnoreLiteral).join("\n")}\n`, "utf8");
    await git(workspacePath, ["config", "--worktree", "core.excludesFile", excludePath]);
    const visible = await git(workspacePath, ["status", "--porcelain=v1", "--", ...linkedPaths]);
    if (visible) throw new Error(`Linked workspace paths are not excluded from Git status: ${visible}`);
  }

  private async linkIgnoredPaths(sourceRoot: string, workspaceRoot: string, warnings: string[]) {
    const output = await git(sourceRoot, [
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory",
      "-z",
    ]);
    const candidates = output.split("\0").filter(Boolean).filter(isAllowedIgnoredPath);
    const linked: string[] = [];

    for (const relativePathRaw of candidates) {
      const relativePath = relativePathRaw.replace(/\/$/, "");
      const source = resolve(sourceRoot, relativePath);
      const destination = resolve(workspaceRoot, relativePath);
      if (!isInside(sourceRoot, source) || !isInside(workspaceRoot, destination)) continue;

      try {
        await git(sourceRoot, ["check-ignore", "-q", "--", relativePath]);
        const canonicalSource = await realpath(source);
        if (!isInside(sourceRoot, canonicalSource)) {
          warnings.push(`Skipped ignored path outside the repository: ${relativePath}`);
          continue;
        }
        await access(destination);
        warnings.push(`Skipped existing worktree path: ${relativePath}`);
      } catch (error) {
        const errno = error as NodeJS.ErrnoException;
        if (errno.code && errno.code !== "ENOENT") {
          warnings.push(`Could not link ${relativePath}: ${errno.message}`);
          continue;
        }
        try {
          await mkdir(dirname(destination), { recursive: true });
          await symlink(source, destination);
          linked.push(relativePath);
        } catch (linkError) {
          warnings.push(
            `Could not link ${relativePath}: ${linkError instanceof Error ? linkError.message : String(linkError)}`,
          );
        }
      }
    }
    return linked;
  }

  async snapshot(workspacePath: string): Promise<Snapshot> {
    const output = await git(workspacePath, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
    const entries = output.split("\0").filter(Boolean);
    const snapshot: Snapshot = new Map();
    for (const entry of entries) {
      if (entry.length < 4) continue;
      const status = entry.slice(0, 2);
      const path = entry.slice(3);
      snapshot.set(path, `${status}:${await this.fileFingerprint(join(workspacePath, path))}`);
    }
    return snapshot;
  }

  private async fileFingerprint(path: string) {
    try {
      const stat = await lstat(path);
      if (stat.isSymbolicLink()) return `link:${await readlink(path)}`;
      if (!stat.isFile()) return `other:${stat.size}:${stat.mtimeMs}`;
      const data = await readFile(path);
      return createHash("sha1").update(data).digest("hex");
    } catch {
      return "missing";
    }
  }

  diffSnapshots(before: Snapshot, after: Snapshot) {
    const paths = new Set([...before.keys(), ...after.keys()]);
    return [...paths]
      .filter((path) => before.get(path) !== after.get(path))
      .sort()
      .map((path) => {
        const current = after.get(path);
        const previous = before.get(path);
        const change = !current
          ? ("deleted" as const)
          : !previous || current.startsWith("??")
            ? ("added" as const)
            : ("modified" as const);
        return { path, change };
      });
  }

  async workspaceDirty(workspacePath: string) {
    return Boolean(await git(workspacePath, ["status", "--porcelain"]));
  }

  async deleteWorkspace(args: {
    projectRoot: string;
    workspacePath: string;
    branchName: string;
    branchCreated: boolean;
    confirmDirty: boolean;
  }) {
    const canonicalProject = await realpath(args.projectRoot);
    const canonicalWorkspace = await realpath(args.workspacePath);
    const expectedRoot = await realpath(this.workspacesRoot);
    if (!isInside(expectedRoot, canonicalWorkspace)) {
      throw new Error("Refusing to delete a workspace outside the managed workspace root");
    }
    const dirty = await this.workspaceDirty(canonicalWorkspace);
    if (dirty && !args.confirmDirty) {
      throw new Error("Workspace has uncommitted changes; explicit confirmation is required");
    }
    await git(canonicalProject, [
      "worktree",
      "remove",
      ...(dirty ? ["--force"] : []),
      canonicalWorkspace,
    ]);
    if (args.branchCreated) await git(canonicalProject, ["branch", "-D", args.branchName]);
  }
}
