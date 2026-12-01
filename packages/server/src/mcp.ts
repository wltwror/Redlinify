import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { ZodError, z } from "zod";
import {
  CardinalitySchema,
  CodeRefUpdateSchema,
  DESIGN_DIR_NAME,
  DesignEdgeSchema,
  DesignError,
  DesignNodeSchema,
  DesignStorage,
  DesignViewSchema,
  DiagramTypeSchema,
  EdgeStyleSchema,
  EntityRefSchema,
  NodeShapeSchema,
  NodeStatusSchema,
  NotFoundError,
  RelationKindSchema,
  ThreadKindSchema,
  ThreadTargetTypeSchema,
  ValidationError,
  ViewDirectionSchema,
  ViewPatchSchema,
  findProjectRoot,
  idSlugSchema,
} from "@redlinify/shared";
import { readPackageVersion } from "./version.js";

export interface RedlinifyMcpOptions {
  ensureUi?: (opts?: { openBrowser?: boolean; rootDir?: string }) => Promise<{
    url: string;
    started: boolean;
    browser_opened?: boolean;
  } | null>;
  getRunningUiUrl?: (rootDir?: string) => Promise<string | null>;
  explicitDir?: boolean;
  onRootDirChange?: (rootDir: string) => void;
  unsafeRootDirs?: string[];
}

export const MCP_WORKFLOW_INSTRUCTIONS = `Redlinify is a Git-native architecture & ER workbench in .design/ (IDs: lowercase slugs a-z0-9_-; entity_ref: snake_case).
- Start every turn with get_workspace() to inspect tabs, entity_ref slugs, pending diffs, view_requests, and open threads.
- Edit views via save_view(): mode="replace" (diagram_type: "general"|"er"; optional node.shape: "card"|"decision"|"terminal"|"store"), mode="patch", or mode="acknowledge". Auto-starts UI and returns ui_url.
- Ask in the diagram: set status="needs_input" and anchor a question via post_thread() instead of long chat replies.
- Respect violet locks: never mutate/delete/unlock locked nodes or edges; resolve threads with a 1-line resolution_summary, query get_decisions(), and link code via sync_code_refs().`;

const WireCodeRefSchema = z.object({
  path: z.string(),
  symbol: z.string().optional(),
});

const WireSectionSchema = z.object({
  id: z.string(),
  heading: z.string(),
  items: z.array(z.string()),
});

const WireSectionOpSchema = z.object({
  op: z.enum(["add", "update", "remove"]),
  id: z.string(),
  index: z.number().int().nonnegative().optional(),
  heading: z.string().optional(),
  items: z.array(z.string()).optional(),
  add_items: z.array(z.string()).optional(),
  remove_items: z.array(z.string()).optional(),
});

const WireFieldSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string().optional(),
  pk: z.boolean().optional(),
  fk: z.boolean().optional(),
  unique: z.boolean().optional(),
  nullable: z.boolean().optional(),
  indexed: z.boolean().optional(),
  default_value: z.string().optional(),
  note: z.string().optional(),
});

const WireNodeSchema = z.object({
  id: z.string(),
  entity_ref: z.string().nullable().optional(),
  kind: z.string().optional(),
  shape: NodeShapeSchema.nullable().optional(),
  title: z.string().optional(),
  summary: z.string().nullable().optional(),
  status: NodeStatusSchema.optional(),
  locked: z.boolean().optional(),
  sections: z.array(WireSectionSchema).optional(),
  section_ops: z.array(WireSectionOpSchema).optional(),
  fields: z.array(WireFieldSchema).optional(),
  code_refs: z.array(WireCodeRefSchema).nullable().optional(),
});

const WireEdgeSchema = z.object({
  id: z.string(),
  source: z.string().optional(),
  target: z.string().optional(),
  label: z.string().nullable().optional(),
  step: z.number().int().positive().nullable().optional(),
  style: EdgeStyleSchema.nullable().optional(),
  locked: z.boolean().nullable().optional(),
  source_cardinality: CardinalitySchema.nullable().optional(),
  target_cardinality: CardinalitySchema.nullable().optional(),
  relation_kind: RelationKindSchema.nullable().optional(),
});

function okResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data),
      },
    ],
  };
}

function errResult(err: unknown) {
  if (err instanceof DesignError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: err.code,
            message: err.message,
            ...(err.details !== undefined ? { details: err.details } : {}),
          }),
        },
      ],
    };
  }
  if (err instanceof ZodError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: "VALIDATION_ERROR",
            message: err.message,
            details: err.issues,
          }),
        },
      ],
    };
  }
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          error: "INTERNAL_ERROR",
          message: err instanceof Error ? err.message : String(err),
        }),
      },
    ],
  };
}

function viewDeepLink(baseUrl: string, viewId: string): string {
  return `${baseUrl}/#view=${encodeURIComponent(viewId)}`;
}

function normalizeNodePatch(rawNode: z.infer<typeof WireNodeSchema>) {
  if (!rawNode.section_ops?.length) {
    return rawNode;
  }
  return {
    ...rawNode,
    section_ops: rawNode.section_ops.map((op) => {
      if (op.op === "add") {
        return {
          op: "add" as const,
          section: {
            id: op.id,
            heading: op.heading ?? "",
            items: op.items ?? [],
          },
          ...(op.index !== undefined ? { index: op.index } : {}),
        };
      }
      if (op.op === "update") {
        return {
          op: "update" as const,
          id: op.id,
          ...(op.heading !== undefined ? { heading: op.heading } : {}),
          ...(op.items !== undefined ? { items: op.items } : {}),
          ...(op.add_items !== undefined ? { add_items: op.add_items } : {}),
          ...(op.remove_items !== undefined ? { remove_items: op.remove_items } : {}),
        };
      }
      return {
        op: "remove" as const,
        id: op.id,
      };
    }),
  };
}

function omitNullFields<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function readWorkflowGuideMarkdown(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../skill/SKILL.md"),
    path.resolve(here, "../../../skill/SKILL.md"),
  ];
  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      try {
        return readFileSync(filePath, "utf8");
      } catch {
        // Fall through to compact instructions
      }
    }
  }
  return MCP_WORKFLOW_INSTRUCTIONS;
}

function hasInitializedWorkspace(targetStorage: DesignStorage): boolean {
  return existsSync(
    path.join(targetStorage.rootDir, DESIGN_DIR_NAME, "workspace.json"),
  );
}

function normalizeComparePath(dirPath: string): string {
  const resolved = path.resolve(dirPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isUnsafeDefaultRoot(rootDir: string, unsafeDirs: string[]): boolean {
  const resolved = path.resolve(rootDir);
  const isFsRoot = path.dirname(resolved) === resolved;
  const normalized = normalizeComparePath(resolved);
  const matchesUnsafe =
    isFsRoot ||
    unsafeDirs.some((candidate) => normalizeComparePath(candidate) === normalized);
  if (!matchesUnsafe) return false;
  return (
    !existsSync(path.join(resolved, DESIGN_DIR_NAME, "workspace.json")) &&
    !existsSync(path.join(resolved, ".git"))
  );
}

export function createRedlinifyMcpServer(
  storage: DesignStorage,
  options?: RedlinifyMcpOptions,
): McpServer {
  const server = new McpServer(
    {
      name: "redlinify",
      version: readPackageVersion(),
    },
    {
      instructions: MCP_WORKFLOW_INSTRUCTIONS,
    },
  );

  const unsafeDirs = options?.unsafeRootDirs ?? [os.homedir()];
  let activeStorage = storage;
  let pendingRootsSync: Promise<void> | null = null;

  const syncFromClientRoots = async (): Promise<void> => {
    if (options?.explicitDir) return;
    if (!server.server.getClientCapabilities()?.roots) return;
    try {
      const { roots } = await server.server.listRoots();
      for (const root of roots) {
        if (!root.uri?.startsWith("file:")) continue;
        let candidatePath: string;
        try {
          candidatePath = fileURLToPath(root.uri);
        } catch {
          continue;
        }
        if (!existsSync(candidatePath)) continue;
        const nextRoot = await findProjectRoot(candidatePath);
        if (
          normalizeComparePath(nextRoot) !==
          normalizeComparePath(activeStorage.rootDir)
        ) {
          activeStorage = new DesignStorage(nextRoot);
          options?.onRootDirChange?.(nextRoot);
        }
        break;
      }
    } catch {
      // Client does not support roots/list or timed out; retain activeStorage
    }
  };

  server.server.oninitialized = () => {
    pendingRootsSync = syncFromClientRoots().finally(() => {
      pendingRootsSync = null;
    });
  };

  server.server.setNotificationHandler(
    RootsListChangedNotificationSchema,
    async () => {
      pendingRootsSync = syncFromClientRoots().finally(() => {
        pendingRootsSync = null;
      });
      await pendingRootsSync;
    },
  );

  const getActiveStorage = async (forWrite = false): Promise<DesignStorage> => {
    if (pendingRootsSync) {
      await pendingRootsSync;
    }
    if (
      forWrite &&
      !options?.explicitDir &&
      isUnsafeDefaultRoot(activeStorage.rootDir, unsafeDirs)
    ) {
      throw new ValidationError(
        `Refusing to initialize .design/ in home or filesystem root directory (${activeStorage.rootDir}) because multiple projects would share it. Run 'redlinify mcp' inside a project repo, pass '--dir /path/to/project', or enable MCP workspace roots.`,
      );
    }
    return activeStorage;
  };

  const ensureViewUiUrl = async (
    viewId: string,
    targetRootDir: string,
  ): Promise<string | undefined> => {
    if (!options?.ensureUi) return undefined;
    try {
      const ui = await options.ensureUi({ rootDir: targetRootDir });
      return ui?.url ? viewDeepLink(ui.url, viewId) : undefined;
    } catch {
      return undefined;
    }
  };

  server.registerTool(
    "get_workspace",
    {
      description:
        "Inspect workspace tabs (view_hash, triage/drifted counts), entity_ref slugs, pending semantic diffs, view_requests, and open threads awaiting agent response. Set include_diff=false for status only, or open_browser=true to launch the UI.",
      inputSchema: {
        view_id: z.string().optional(),
        include_diff: z.boolean().optional(),
        open_browser: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async ({ view_id, include_diff, open_browser }) => {
      try {
        const currentStorage = await getActiveStorage(false);
        const validViewId = view_id ? idSlugSchema("view_id").parse(view_id) : undefined;
        if (
          !options?.explicitDir &&
          isUnsafeDefaultRoot(currentStorage.rootDir, unsafeDirs)
        ) {
          return okResult({
            root_dir: path.resolve(currentStorage.rootDir),
            initialized: false,
            project_name:
              path.basename(currentStorage.rootDir) || "redlinify-project",
            tabs: [],
            workspace_threads_waiting_on_agent: 0,
            workspace_threads_waiting_on_human: 0,
            view_requests: [],
            entity_refs: {},
          });
        }
        const status = await currentStorage.getWorkspaceStatus();
        const feedback =
          include_diff === false
            ? null
            : await currentStorage.getPendingFeedback(validViewId);

        let uiFields: Record<string, unknown> = {};
        if (open_browser) {
          if (!options?.ensureUi) {
            uiFields = { ui_available: false };
          } else {
            const ui = await options.ensureUi({
              openBrowser: true,
              rootDir: currentStorage.rootDir,
            });
            if (ui?.url) {
              uiFields = {
                ui_available: true,
                ui_url: validViewId ? viewDeepLink(ui.url, validViewId) : ui.url,
                ui_started: ui.started,
                browser_opened: Boolean(ui.browser_opened),
              };
            } else {
              uiFields = { ui_available: false };
            }
          }
        } else if (options?.getRunningUiUrl) {
          const runningUrl = await options
            .getRunningUiUrl(currentStorage.rootDir)
            .catch(() => null);
          if (runningUrl) {
            uiFields = {
              ui_url: validViewId ? viewDeepLink(runningUrl, validViewId) : runningUrl,
            };
          }
        }

        return okResult({
          root_dir: path.resolve(currentStorage.rootDir),
          ...status,
          ...(feedback
            ? {
                view_diffs: feedback.view_diffs,
                view_hashes: feedback.view_hashes,
                pending_threads: feedback.pending_threads,
              }
            : {}),
          ...uiFields,
        });
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "get_view",
    {
      description:
        "Read a semantic DesignView (zero coordinates), view_hash, open threads, and optional 1-line ADR resolution summaries.",
      inputSchema: {
        view_id: z.string(),
        include_resolved_summaries: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async ({ view_id, include_resolved_summaries }) => {
      try {
        const currentStorage = await getActiveStorage(false);
        const validViewId = idSlugSchema("view_id").parse(view_id);
        const [{ view, view_hash }, open_threads] = await Promise.all([
          currentStorage.readView(validViewId),
          currentStorage.listThreads({ view_id: validViewId, status: "open" }),
        ]);

        if (!include_resolved_summaries) {
          return okResult({ view, view_hash, open_threads });
        }

        const resolvedThreads = await currentStorage.listThreads({
          view_id: validViewId,
          status: "resolved",
        });
        const resolved_summaries = resolvedThreads.map((t) => ({
          id: t.id,
          target_type: t.target_type,
          target_id: t.target_id,
          entity_ref: t.entity_ref,
          kind: t.kind,
          resolution_summary: t.resolution_summary ?? "",
        }));

        return okResult({
          view,
          view_hash,
          open_threads,
          resolved_summaries,
        });
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "get_decisions",
    {
      description:
        "Query resolved Decision (ADR) transcripts—or open/all threads via status—filtered by view_id, target_id, entity_ref, or query.",
      inputSchema: {
        view_id: z.string().optional(),
        target_id: z.string().optional(),
        entity_ref: z.string().optional(),
        query: z.string().optional(),
        status: z.enum(["resolved", "open", "all"]).optional(),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async ({ view_id, target_id, entity_ref, query, status }) => {
      try {
        const currentStorage = await getActiveStorage(false);
        const threads = await currentStorage.listThreads({
          status: status === "all" ? undefined : (status ?? "resolved"),
          view_id: view_id ? idSlugSchema("view_id").parse(view_id) : undefined,
          target_id: target_id ? idSlugSchema("target_id").parse(target_id) : undefined,
          entity_ref: entity_ref ? EntityRefSchema.parse(entity_ref) : undefined,
          query,
        });
        return okResult({ threads });
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "save_view",
    {
      description:
        'Create, patch, or acknowledge a DesignView (auto-initializes .design/ & starts the local UI). mode="replace" writes full nodes/edges; mode="patch" upserts nodes/edges by id (supports section_ops & null clears) and applies remove_nodes/remove_edges; mode="acknowledge" advances checkpoints.',
      inputSchema: {
        view_id: z.string().optional(),
        mode: z.enum(["replace", "patch", "acknowledge"]).optional(),
        base_hash: z.string().optional(),
        title: z.string().optional(),
        diagram_type: DiagramTypeSchema.optional(),
        direction: ViewDirectionSchema.optional(),
        nodes: z.array(WireNodeSchema).optional(),
        edges: z.array(WireEdgeSchema).optional(),
        remove_nodes: z.array(z.string()).optional(),
        remove_edges: z.array(z.string()).optional(),
        fulfill_request_id: z.string().optional(),
        force: z.boolean().optional(),
        acknowledge_views: z
          .array(z.object({ view_id: z.string(), base_hash: z.string() }))
          .optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async ({
      view_id,
      mode,
      base_hash,
      title,
      diagram_type,
      direction,
      nodes,
      edges,
      remove_nodes,
      remove_edges,
      fulfill_request_id,
      force,
      acknowledge_views,
    }) => {
      try {
        const currentStorage = await getActiveStorage(true);
        const resolvedMode =
          mode ?? (acknowledge_views?.length ? "acknowledge" : "replace");

        if (resolvedMode === "acknowledge") {
          const entries =
            acknowledge_views && acknowledge_views.length > 0
              ? acknowledge_views
              : view_id && base_hash
                ? [{ view_id, base_hash }]
                : null;
          if (!entries) {
            throw new ValidationError(
              "Provide acknowledge_views or view_id + base_hash for save_view mode='acknowledge'",
            );
          }
          const validatedEntries = entries.map((e) => ({
            view_id: idSlugSchema("view_id").parse(e.view_id),
            base_hash: z.string().min(1, "base_hash is required").parse(e.base_hash),
          }));
          const res = await currentStorage.acknowledgeFeedback(validatedEntries);
          return okResult({ mode: "acknowledge", ...res });
        }

        if (!view_id) {
          throw new ValidationError("view_id is required for save_view");
        }
        const validViewId = idSlugSchema("view_id").parse(view_id);

        if (resolvedMode === "patch") {
          if (!base_hash) {
            throw new ValidationError(
              "base_hash is required for save_view mode='patch'",
            );
          }
          const { view: currentView } = await currentStorage.readView(validViewId);
          const existingNodeIds = new Set(currentView.nodes.map((n) => n.id));
          const existingEdgeIds = new Set(currentView.edges.map((e) => e.id));

          const add_nodes = [];
          const update_nodes = [];
          for (const rawNode of nodes ?? []) {
            const validNodeId = idSlugSchema("node.id").parse(rawNode.id);
            if (existingNodeIds.has(validNodeId)) {
              update_nodes.push(normalizeNodePatch(rawNode));
            } else {
              add_nodes.push(DesignNodeSchema.parse(omitNullFields(rawNode)));
            }
          }

          const add_edges = [];
          const update_edges = [];
          for (const rawEdge of edges ?? []) {
            const validEdgeId = idSlugSchema("edge.id").parse(rawEdge.id);
            if (existingEdgeIds.has(validEdgeId)) {
              update_edges.push(rawEdge);
            } else {
              add_edges.push(DesignEdgeSchema.parse(omitNullFields(rawEdge)));
            }
          }

          const meta =
            title !== undefined || direction !== undefined || diagram_type !== undefined
              ? {
                  ...(title !== undefined ? { title } : {}),
                  ...(direction !== undefined ? { direction } : {}),
                  ...(diagram_type !== undefined ? { diagram_type } : {}),
                }
              : undefined;

          const parsedPatch = ViewPatchSchema.parse({
            ...(meta ? { meta } : {}),
            ...(add_nodes.length > 0 ? { add_nodes } : {}),
            ...(update_nodes.length > 0 ? { update_nodes } : {}),
            ...(remove_nodes?.length ? { remove_nodes } : {}),
            ...(add_edges.length > 0 ? { add_edges } : {}),
            ...(update_edges.length > 0 ? { update_edges } : {}),
            ...(remove_edges?.length ? { remove_edges } : {}),
          });

          const res = await currentStorage.patchView({
            view_id: validViewId,
            base_hash,
            patch: parsedPatch,
            actor: "agent",
          });
          const ui_url = await ensureViewUiUrl(
            res.view.id,
            currentStorage.rootDir,
          );
          return okResult({
            mode: "patch",
            view_id: res.view.id,
            view_hash: res.view_hash,
            node_count: res.view.nodes.length,
            edge_count: res.view.edges.length,
            ...(ui_url ? { ui_url } : {}),
          });
        }

        if (!title || !title.trim()) {
          throw new ValidationError(
            "title is required when calling save_view in mode='replace'",
          );
        }

        const sanitizedView = DesignViewSchema.parse({
          id: validViewId,
          title,
          diagram_type: diagram_type ?? "general",
          direction: direction ?? "TB",
          nodes: (nodes ?? []).map((n) => omitNullFields(n)),
          edges: (edges ?? []).map((e) => omitNullFields(e)),
        });

        const res = await currentStorage.upsertView({
          view: sanitizedView,
          base_hash,
          fulfill_request_id: fulfill_request_id
            ? idSlugSchema("fulfill_request_id").parse(fulfill_request_id)
            : undefined,
          actor: "agent",
          force,
        });
        const ui_url = await ensureViewUiUrl(
          res.view.id,
          currentStorage.rootDir,
        );
        return okResult({
          mode: "replace",
          view_id: res.view.id,
          view_hash: res.view_hash,
          created: res.created,
          node_count: res.view.nodes.length,
          edge_count: res.view.edges.length,
          ...(ui_url ? { ui_url } : {}),
        });
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "post_thread",
    {
      description:
        "Create an anchored thread (question, change_request, decision, drift_alert) or reply; resolve=true requires a 1-line resolution_summary (Decisions).",
      inputSchema: {
        thread_id: z.string().optional(),
        target_type: ThreadTargetTypeSchema.optional(),
        view_id: z.string().optional(),
        target_id: z.string().optional(),
        entity_ref: z.string().optional(),
        kind: ThreadKindSchema.optional(),
        body: z.string(),
        resolve: z.boolean().optional(),
        reopen: z.boolean().optional(),
        resolution_summary: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
      },
    },
    async (args) => {
      try {
        const currentStorage = await getActiveStorage(true);
        const thread = await currentStorage.postThreadMessage({
          thread_id: args.thread_id
            ? idSlugSchema("thread_id").parse(args.thread_id)
            : undefined,
          target_type: args.target_type,
          view_id: args.view_id ? idSlugSchema("view_id").parse(args.view_id) : undefined,
          target_id: args.target_id
            ? idSlugSchema("target_id").parse(args.target_id)
            : undefined,
          entity_ref: args.entity_ref
            ? EntityRefSchema.parse(args.entity_ref)
            : undefined,
          kind: args.kind,
          body: z.string().trim().min(1, "body is required").parse(args.body),
          resolve: args.resolve,
          reopen: args.reopen,
          resolution_summary: args.resolution_summary,
          author: "agent",
        });
        return okResult({ thread });
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerTool(
    "sync_code_refs",
    {
      description:
        "Link source code_refs and status ('implemented' | 'drifted') onto nodes (including locked nodes) without clobbering unrelated pending human edits.",
      inputSchema: {
        view_id: z.string(),
        updates: z.array(
          z.object({
            node_id: z.string(),
            status: z.enum(["implemented", "drifted"]),
            code_refs: z.array(WireCodeRefSchema),
          }),
        ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ view_id, updates }) => {
      try {
        const currentStorage = await getActiveStorage(true);
        if (updates.length === 0) {
          throw new ValidationError("updates must contain at least one entry");
        }
        const parsedUpdates = updates.map((u) => CodeRefUpdateSchema.parse(u));
        const res = await currentStorage.syncCodeRefs({
          view_id,
          updates: parsedUpdates,
        });
        return okResult({
          view_id: res.view.id,
          view_hash: res.view_hash,
          updated_node_ids: res.updated_node_ids,
        });
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.registerPrompt(
    "draft-architecture",
    {
      title: "Draft Architecture View",
      description:
        "Inspect the codebase and draft or refine a structured general architecture view in Redlinify.",
      argsSchema: {
        focus: z.string().optional(),
        view_id: z.string().optional(),
      },
    },
    ({ focus, view_id }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Follow the Redlinify MCP workflow to draft or update a general architecture view:",
              "1. Call get_workspace() to inspect existing tabs, entity_ref slugs, pending edits, and open threads.",
              focus
                ? `2. Inspect source modules related to "${focus}" and identify core services, data stores, and entrypoints.`
                : "2. Inspect the repository's modules, entrypoints, data stores, and external boundaries.",
              `3. Call save_view() with mode="replace"${view_id ? ` on view_id="${view_id}"` : ""} (diagram_type="general", using node.shape "card" | "decision" | "terminal" | "store" where helpful, concise sections, and stable entity_ref slugs) and preserve any locked nodes/edges.`,
              '4. For any ambiguous design decision, set status="needs_input" and anchor a question via post_thread() instead of guessing.',
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "draft-er-schema",
    {
      title: "Draft ER Schema View",
      description:
        "Model entities, typed attributes (PK/FK/UQ, nullable), and Crow's Foot cardinalities in Redlinify.",
      argsSchema: {
        domain: z.string().optional(),
        view_id: z.string().optional(),
      },
    },
    ({ domain, view_id }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Follow the Redlinify MCP workflow to model a Crow's Foot ER diagram:",
              "1. Call get_workspace() to inspect existing views and entity_ref slugs.",
              domain
                ? `2. Extract entities, columns, constraints, and relationships for the "${domain}" domain.`
                : "2. Extract entities, columns, constraints, and relationships from the project's schema/models.",
              `3. Call save_view() with mode="replace"${view_id ? ` on view_id="${view_id}"` : ""} and diagram_type="er", populating node.fields (pk, fk, unique, nullable, type) and edge cardinalities ("1" | "0..1" | "1..*" | "0..*", relation_kind: "association" | "subtype").`,
              '4. Flag open schema trade-offs with status="needs_input" and post_thread().',
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "review-feedback",
    {
      title: "Review Human Feedback",
      description:
        "Inspect pending human diagram edits, thread replies, and view requests, then apply and acknowledge them.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Review and incorporate pending human feedback from the Redlinify workbench:",
              "1. Call get_workspace() to inspect pending view_diffs, pending_threads, and view_requests.",
              "2. Call get_view(view_id) on any view with changes or threads to inspect exact details while respecting all locked (violet) nodes and edges.",
              "3. Implement agreed changes in code/views, link files with sync_code_refs(), resolve discussions via post_thread(resolve=true, resolution_summary='...'), and advance checkpoints using save_view(mode='acknowledge').",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerResource(
    "workspace",
    "redlinify://workspace",
    {
      title: "Redlinify Workspace Status",
      description:
        "Live .design workspace metadata, tabs, entity_ref slugs, pending diffs, view requests, and open threads.",
      mimeType: "application/json",
    },
    async (uri) => {
      const currentStorage = await getActiveStorage(false);
      if (!hasInitializedWorkspace(currentStorage)) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(
                {
                  initialized: false,
                  root_dir: currentStorage.rootDir,
                  tabs: [],
                  entity_refs: {},
                  view_requests: [],
                  pending_feedback: {
                    view_hashes: {},
                    view_diffs: [],
                    pending_threads: [],
                    view_requests: [],
                  },
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      const [status, pending_feedback] = await Promise.all([
        currentStorage.getWorkspaceStatus(),
        currentStorage.getPendingFeedback(),
      ]);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                root_dir: currentStorage.rootDir,
                ...status,
                pending_feedback,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerResource(
    "decisions",
    "redlinify://decisions",
    {
      title: "Redlinify Decision Log",
      description:
        "Resolved architectural and schema discussion threads persisted as project Decisions (ADRs).",
      mimeType: "application/json",
    },
    async (uri) => {
      const currentStorage = await getActiveStorage(false);
      if (!hasInitializedWorkspace(currentStorage)) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(
                {
                  initialized: false,
                  root_dir: currentStorage.rootDir,
                  decisions: [],
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      const decisions = await currentStorage.listThreads({
        status: "resolved",
      });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                initialized: true,
                root_dir: currentStorage.rootDir,
                decisions,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerResource(
    "workflow",
    "redlinify://workflow",
    {
      title: "Redlinify Agent Workflow Guide",
      description:
        "Complete Redlinify skill & MCP collaboration workflow instructions (SKILL.md).",
      mimeType: "text/markdown",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: readWorkflowGuideMarkdown(),
        },
      ],
    }),
  );

  server.registerResource(
    "view",
    new ResourceTemplate("redlinify://views/{view_id}", {
      list: async () => {
        const currentStorage = await getActiveStorage(false);
        if (!hasInitializedWorkspace(currentStorage)) {
          return { resources: [] };
        }
        const status = await currentStorage.getWorkspaceStatus();
        return {
          resources: status.tabs.map((tab) => ({
            uri: `redlinify://views/${tab.view_id}`,
            name: tab.title,
            description:
              tab.description ??
              (tab.diagram_type === "er"
                ? "Crow's Foot ER diagram view"
                : "Architecture diagram view"),
            mimeType: "application/json",
          })),
        };
      },
    }),
    {
      title: "Redlinify Semantic View",
      description:
        "Git-tracked semantic diagram JSON, canonical hash, and open threads for a specific view.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const currentStorage = await getActiveStorage(false);
      if (!hasInitializedWorkspace(currentStorage)) {
        throw new NotFoundError(
          `Redlinify workspace is not initialized in ${currentStorage.rootDir}`,
        );
      }
      const rawViewId = Array.isArray(variables.view_id)
        ? variables.view_id[0]
        : variables.view_id;
      const viewId = idSlugSchema("view_id").parse(rawViewId ?? "");
      const [{ view, view_hash }, open_threads] = await Promise.all([
        currentStorage.readView(viewId),
        currentStorage.listThreads({ view_id: viewId, status: "open" }),
      ]);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify({ view, view_hash, open_threads }, null, 2),
          },
        ],
      };
    },
  );

  return server;
}
