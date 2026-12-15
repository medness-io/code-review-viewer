import type { ReviewFileItem } from "./types";

export interface TreeDirNode {
  kind: "dir";
  id: string;
  name: string;
  children: TreeNode[];
  fileCount: number;
  added: number;
  deleted: number;
}

export interface TreeFileNode {
  kind: "file";
  id: string;
  name: string;
  file: ReviewFileItem;
}

export type TreeNode = TreeDirNode | TreeFileNode;

interface MutableDir {
  id: string;
  name: string;
  dirs: Map<string, MutableDir>;
  files: TreeFileNode[];
}

function finalizeDir(dir: MutableDir): TreeDirNode {
  const sortedDirs = [...dir.dirs.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(finalizeDir);

  const sortedFiles = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));

  // GitHub-style single-child directory compaction: collapse a -> b -> c into "a/b/c".
  if (sortedDirs.length === 1 && sortedFiles.length === 0) {
    const only = sortedDirs[0];
    return {
      kind: "dir",
      id: `${dir.id}/${only.name}`,
      name: `${dir.name}/${only.name}`,
      children: only.children,
      fileCount: only.fileCount,
      added: only.added,
      deleted: only.deleted,
    };
  }

  const children: TreeNode[] = [...sortedDirs, ...sortedFiles];
  let fileCount = sortedFiles.length;
  let added = sortedFiles.reduce((acc, f) => acc + f.file.added, 0);
  let deleted = sortedFiles.reduce((acc, f) => acc + f.file.deleted, 0);
  for (const d of sortedDirs) {
    fileCount += d.fileCount;
    added += d.added;
    deleted += d.deleted;
  }

  return {
    kind: "dir",
    id: dir.id,
    name: dir.name,
    children,
    fileCount,
    added,
    deleted,
  };
}

/**
 * Builds a sorted, single-child-compacted directory tree from the visible files.
 * Multi-repo reviews group top-level folders by repoName; single-repo reviews start at repo root.
 */
export function buildFileTree(
  files: readonly ReviewFileItem[],
  multiRepo: boolean
): TreeNode[] {
  const root: MutableDir = { id: "", name: "", dirs: new Map(), files: [] };

  for (const file of files) {
    const rawParts = file.path.split("/").filter(Boolean);
    const parts = multiRepo ? [file.repoName, ...rawParts] : rawParts;
    if (parts.length === 0) continue;

    let cur = root;
    let curPath = "";
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      curPath = curPath ? `${curPath}/${seg}` : seg;
      let next = cur.dirs.get(seg);
      if (!next) {
        next = { id: curPath, name: seg, dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }

    const leafName = parts[parts.length - 1];
    cur.files.push({
      kind: "file",
      id: file.fileKey,
      name: leafName,
      file,
    });
  }

  const topDirs = [...root.dirs.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(finalizeDir);
  const topFiles = [...root.files].sort((a, b) => a.name.localeCompare(b.name));
  return [...topDirs, ...topFiles];
}
