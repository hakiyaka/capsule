"use strict";

// One full-server task per conversation. Never guess from cwd, time, the
// latest task or a tool call ID. A stdio connection may multiplex threads.
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const storage = require("./storage.cjs");
const core = require("./core.cjs");
const continuity = require("./continuity.cjs");

function keyFor(client, meta, env = process.env) {
  const value = v => typeof v === "string" && v.trim() && v.length <= 512 && !/[\x00-\x1f]/.test(v);
  const candidates = [
    // T3 passes this to its stdio servers independently of provider turns.
    ["t3", env.T3CODE_THREAD_ID],
    ["t3", meta?.["t3code/threadId"]],
    ["claude", meta?.["claudecode/sessionId"]],
    ["antigravity", meta?.conversationId],
    [/codex/i.test(client) ? "codex" : "thread:" + client, meta?.threadId],
    [/claude/i.test(client) ? "claude" : "session:" + client, meta?.sessionId],
    ["antigravity", env.ANTIGRAVITY_CONVERSATION_ID],
    ["claude", env.CLAUDE_CODE_SESSION_ID],
  ];
  // A child launched from a development shell may inherit an unrelated
  // CODEX_THREAD_ID. Use the per-call threadId from the actual Codex client.
  const selected = candidates.find(([, id]) => value(id));
  return selected ? storage.sha256(JSON.stringify(selected)) : null;
}

function linkedTask(key, goal, create) {
  const dir = path.join(core.stateRoot(), "continuity", "threads");
  if (create) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null;
  const file = path.join(dir, key);
  function read() {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isFile() || stat.size !== 36) throw new Error("Invalid task link");
    const id = fs.readFileSync(file, "utf8");
    if (!continuity.valid(id)) throw new Error("Invalid task handle");
    try { continuity.directory(id); return id; }
    catch (e) {
      if (e.code !== "CONTINUITY_NOT_FOUND") throw e;
      return null;
    }
  }
  const existing = read();
  if (existing || !create) return existing;
  // Publish the new binding only after its complete task exists. Serialize
  // concurrent first calls and replacement of a forgotten task.
  const lock = file + ".lock";
  const fd = fs.openSync(lock, "wx", 0o600);
  try {
    const winner = read();
    if (winner) return winner;
    const id = continuity.start(goal, true);
    storage.writeTextAtomic(file, id, { mode: 0o600 });
    return id;
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}

function createSession(images) {
  let client, connection, active;
  function reset(info) {
    client = String(info?.name || "").slice(0, 128);
    connection = randomBytes(20).toString("hex");
    active = null;
  }
  reset();

  function route(request, meta) {
    const p = request.payload ?? {};
    const key = keyFor(client, meta) || connection;
    const changed = active?.key !== key;
    if (changed) {
      images.clear();
      active = { key };
    }
    const control = request.action === "continuity";
    if (p.continuity_id !== undefined || (control && ["help", "start"].includes(p.operation))) return null;
    if (!control && !continuity.eligible(request)) return null;
    if (control && !["resume", "checkpoint", "list", "forget", "recall"].includes(p.operation)) return null;
    const create = !control || p.operation === "checkpoint";
    const goal = "Continue " + request.action + (typeof p.path === "string" ? " · " + path.basename(p.path).slice(0, 100) : "");
    const id = linkedTask(key, goal, create);
    if (!id) {
      const e = new Error("CONTINUITY_NOT_FOUND");
      e.code = "CONTINUITY_NOT_FOUND";
      throw e;
    }
    const first = active.id !== id;
    active.id = id;
    if (control) return { id, control: true };
    const scope = { id, args: request, automatic: true, first };
    if (first) scope.handoff = continuity.handoff(id);
    return scope;
  }
  return { reset, route, key:meta => keyFor(client,meta) || connection };
}

// Claude's hook receives the session ID even when stdin lacks per-call metadata.
function forClaude(session, args) {
  if (!session || args.payload?.continuity_id !== undefined) return;
  const op = args.payload?.operation;
  const control = args.action === "continuity";
  if (control ? !["resume", "checkpoint", "list", "recall", "forget"].includes(op) : !continuity.eligible(args)) return;
  const key = keyFor("claude", { sessionId: session }, {});
  if (!key) return;
  return linkedTask(key, "Continue " + args.action, !control || op === "checkpoint");
}

module.exports = { createSession, keyFor, forClaude };
