import type { DatabaseSync } from "node:sqlite";
import type { CoChangeResult } from "./history/cochange.js";
import type { ImpactResult } from "./impact/impact.js";
import type { WorkingChange } from "./history/diff.js";

export interface Chunk {
  id: string;
  fileId: string;
  chunkType: "function" | "class" | "module";
  name: string | null;
  content: string;
  startLine: number;
  endLine: number;
  tokenCount: number;
  metadata?: Record<string, unknown>;
}

export interface GraphNode {
  id: string;
  chunkType: string;
  name: string | null;
  path: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  edgeType: "calls" | "extends" | "imports";
  weight: number;
}

export interface SubgraphResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  error?: string;
}

export interface IndexResult {
  success: boolean;
  projectId: string;
  projectPath: string;
  filesIndexed: number;
  filesSkipped: number;
  totalFiles: number;
  history?: HistoryResult;
  error?: string;
}

export type HistoryStatus = "full" | "incremental" | "up-to-date" | "not-a-git-repo" | "no-commits" | "error";

export interface HistoryResult {
  status: HistoryStatus;
  headSha?: string;
  commitsProcessed: number;
  /** Commits ignored as bulk changes (too many files) or touching only ignored files */
  commitsSkipped: number;
  files: number;
  pairs: number;
  error?: string;
}

export interface StatusResult {
  indexed: boolean;
  projectId?: string;
  projectPath: string;
  files?: number;
  chunks?: number;
  indexedAt?: number;
  history?: {
    headSha: string;
    minedAt: number;
    commitsProcessed: number;
    commitsSkipped: number;
    files: number;
    pairs: number;
  };
}

export type { CoChangeResult, CoChangeSource } from "./history/cochange.js";
export type { ImpactResult, ImpactSignal, ImpactSignalKind } from "./impact/impact.js";

export interface CoChangeQuery {
  projectPath: string;
  /** Files being changed — absolute, or relative to the project root */
  files: string[];
  limit?: number;
  /** Minimum number of shared commits (default 1) */
  minSupport?: number;
  /** Minimum recency-weighted confidence (default 0.1) */
  minConfidence?: number;
}

export interface CoChangeResponse {
  results: CoChangeResult[];
  /** Input files with no recorded history (new, ignored, or outside the repo) */
  unknownFiles: string[];
  historyAvailable: boolean;
}

export interface ImpactQuery {
  projectPath: string;
  /** Files being changed — absolute, or relative to the project root */
  files: string[];
  limit?: number;
  /** How many import hops to follow for dependents (default 2) */
  depth?: number;
}

export interface ImpactResponse {
  results: ImpactResult[];
  /** Input files with no co-change history */
  unknownFiles: string[];
  historyAvailable: boolean;
  graphAvailable: boolean;
}

export type { WorkingChange } from "./history/diff.js";

export interface CheckQuery {
  projectPath: string;
  /** Only staged changes (pre-commit); default: staged + unstaged + untracked vs HEAD */
  staged?: boolean;
  /** Compare against the merge-base with this ref (branch / PR review) */
  base?: string;
  /** Only report partners of these changed files (project-relative); the rest of the change still counts as touched */
  only?: string[];
  /** Only report files whose strongest single signal reaches this (default 0.6) */
  minScore?: number;
  limit?: number;
}

export interface CheckResponse {
  /** Files in the change, as git reports them */
  changed: WorkingChange[];
  /** Likely affected files that are not part of the change */
  missing: ImpactResult[];
  /** Changed files with no co-change history (new or ignored) */
  unknownFiles: string[];
  historyAvailable: boolean;
  graphAvailable: boolean;
  /** Set when the change is too big to say anything useful (bulk / refactor) */
  skipped?: string;
}

export type { PilotResult, PilotFile, OutlineSymbol } from "./pilot/pilot.js";
import type { OutlineSymbol, PilotResult } from "./pilot/pilot.js";

export interface PilotQuery {
  projectPath: string;
  /** What the agent is about to do, in plain words */
  task: string;
  /** Files the agent already named or has open */
  files?: string[];
  /** Token budget for the map (default 1500) */
  budget?: number;
  /** Expand the matched files with impact(): co-changes, importers, tests (default true) */
  expand?: boolean;
}

export interface OutlineResponse {
  path: string;
  symbols: OutlineSymbol[];
  /** Estimated tokens to read the whole file */
  fileTokens: number;
  indexed: boolean;
}

export interface SymbolLocation {
  path: string;
  line: number;
}

export interface FindSymbolResponse {
  name: string;
  definitions: Array<OutlineSymbol & { path: string; exported: boolean }>;
  /** Uses grouped by file, definitions excluded */
  uses: Array<{ path: string; lines: number[] }>;
  totalUses: number;
}

export interface UsageSummary {
  calls: number;
  responseTokens: number;
  fullFilesTokens: number;
  savedTokens: number;
  savingsPercent: number;
}

export interface UsageStats {
  global: UsageSummary;
  byProject: Record<string, UsageSummary>;
}

export interface RecordUsageParams {
  createdAt?: number;
  projectPath: string;
  tool: string;
  responseTokens: number;
  fullFilesTokens: number;
  savedTokens: number;
  /** Quién llamó: claude, antigravity… */
  agent?: string;
  session?: string;
}

export interface HandoffNote {
  ts: string;
  agent?: string;
  text: string;
}

export interface HandoffState {
  summary: string;
  activeFiles: string[];
  nextSteps?: string;
  agent?: string;
  updatedAt: string;
  /** Notas añadidas sin pisar el resumen (subagentes, otra IA), las últimas primero en el tiempo */
  notes?: HandoffNote[];
}

export interface SetHandoffParams {
  projectPath: string;
  summary: string;
  activeFiles?: string[];
  nextSteps?: string;
  agent?: string;
  updatedAt?: string;
}

export interface GetHandoffParams {
  projectPath: string;
}

export interface GetHandoffResult {
  handoff: HandoffState | null;
  gitStatus?: string;
}

export interface IContextEngine {
  init(): Promise<void>;
  index(params: { projectPath: string; force?: boolean; paths?: string[] }): Promise<IndexResult>;
  mineHistory(params: { projectPath: string; force?: boolean; maxCommits?: number }): Promise<HistoryResult>;
  coChanges(params: CoChangeQuery): CoChangeResponse;
  impact(params: ImpactQuery): ImpactResponse;
  checkChange(params: CheckQuery): Promise<CheckResponse>;
  /** Index and mine history if they're missing or older than maxAgeMs (default 5 min): cheap when nothing changed */
  ensureFresh(params: { projectPath: string; maxAgeMs?: number }): Promise<void>;
  /** Root of the indexed project this path is in (the innermost one), or null: how a folder without git is recognised */
  projectRootFor(path: string): string | null;
  pilot(params: PilotQuery): PilotResult;
  outline(params: { projectPath: string; file: string }): OutlineResponse;
  findSymbol(params: { projectPath: string; name: string; limit?: number }): FindSymbolResponse;
  /** Project-relative paths of every indexed file */
  indexedFiles(params: { projectPath: string }): string[];
  status(params: { projectPath: string }): Promise<StatusResult>;
  graph(params: {
    target: string;
    projectPath: string;
    depth?: number;
    direction?: string;
  }): Promise<SubgraphResult>;
  recordUsage(params: RecordUsageParams): void;
  getUsageStats(params?: { projectPath?: string }): UsageStats;
  setHandoff(params: SetHandoffParams): HandoffState;
  getHandoff(params: GetHandoffParams): Promise<GetHandoffResult>;
  getHandoffRecord(params: GetHandoffParams): HandoffState | null;
  clearHandoff(params: { projectPath: string }): boolean;
  addHandoffNote(params: { projectPath: string; text: string; agent?: string }): HandoffState;
  /** La base SQLite, para consultas de solo lectura del orquestador (tablas compartidas) */
  database(): DatabaseSync;
  close(): void;
}
