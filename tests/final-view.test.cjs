"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createFinalView } = require("../client/final-view.cjs");
const capsuleTools = require("../mcp/schema.cjs");

const catalog = () => ({ tools: JSON.parse(JSON.stringify(capsuleTools)) });
const request = () => ({ name: "restore_tools", arguments: {} });
const options = (extra = {}) => ({
  catalog: catalog(), allowFinal: true, allowRestore: true,
  listTools: async () => catalog(), ...extra,
});

test("opt-out preserves the original tools without re-listing", async () => {
  let calls = 0;
  for (const consent of [{}, { allowFinal: true }, { allowRestore: true }, { allowFinal: 1, allowRestore: true }]) {
    const original = catalog();
    const view = createFinalView({ catalog: original, listTools() { calls++; }, ...consent });
    assert.equal(view.shortened, false);
    assert.equal(view.tools, original.tools);
    await assert.rejects(view.restore(request()), /not available/);
  }
  assert.equal(calls, 0);
  assert.equal(createFinalView(options({ listTools: undefined })).shortened, false);
  assert.equal(createFinalView(options({ mode: "unsupported" })).shortened, false);
  assert.throws(() => createFinalView({ catalog: [] }), /full MCP/);
});

test("short views replace only the catalogue for the final step", async () => {
  for (const mode of ["ready", "guided"]) {
    const original = catalog();
    const previous = JSON.stringify(original);
    const fresh = catalog();
    let calls = 0;
    const view = createFinalView(options({ catalog: original, mode, listTools: async () => { calls++; return fresh; } }));
    assert.equal(view.shortened, true);
    assert.equal(view.tools.length, 1);
    const tool = view.tools[0];
    assert.equal(tool.name, "restore_tools");
    assert.equal(Object.hasOwn(tool, "description"), mode === "guided");
    assert.deepEqual(tool.inputSchema, { type: "object", properties: {}, additionalProperties: false });
    assert.equal(calls, 0);
    for (const textOrInvalid of ["restore_tools", { name: "restore_tools", arguments: [] },
      { name: "restore_tools", arguments: { extra: 1 } }, { ...request(), extra: true },
      { name: "capsule", arguments: {} }]) {
      await assert.rejects(view.restore(textOrInvalid), /typed restore_tools/);
    }
    assert.equal(calls, 0);
    assert.equal(await view.restore(request()), fresh.tools);
    await assert.rejects(view.restore(request()), /not available/);
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(original), previous);
    assert.equal(view.tools[0].name, "restore_tools");
  }
});

test("paginated, multi-tool, extended and changed catalogues use the full view", () => {
  const a = catalog(); a.tools[0].annotations = { readOnlyHint: true };
  const b = catalog(); b.tools[0].inputSchema.properties.payload.additionalProperties = false;
  const c = catalog(); c.tools[0].name = "another";
  for (const original of [a, b, c, { ...catalog(), nextCursor: "page-2" },
    { ...catalog(), _meta: {} }, { tools: [] }, { tools: [...catalog().tools, ...catalog().tools] }]) {
    const view = createFinalView(options({ catalog: original }));
    assert.equal(view.shortened, false);
    assert.equal(view.tools, original.tools);
  }
  const compact = catalog();
  delete compact.tools[0].inputSchema.properties.payload.additionalProperties;
  assert.equal(createFinalView(options({ catalog: compact })).shortened, true);
});

test("a failed or changed re-list cannot be retried or silently used", async () => {
  const compact = catalog();
  delete compact.tools[0].inputSchema.properties.payload.additionalProperties;
  for (const next of [() => compact, () => ({ ...catalog(), nextCursor: "more" }),
    () => ({ tools: [] }), () => { throw new Error("Permission withdrawn"); }]) {
    let calls = 0;
    const view = createFinalView(options({ listTools() { calls++; return next(); } }));
    await assert.rejects(view.restore(request()));
    await assert.rejects(view.restore(request()), /not available/);
    assert.equal(calls, 1);
  }
});

test("closing or concurrently claiming a final view never issues a second request", async () => {
  let finish, calls = 0;
  const view = createFinalView(options({ listTools() { calls++; return new Promise((r) => { finish = r; }); } }));
  const pending = view.restore(request());
  await assert.rejects(view.restore(request()), /not available/);
  view.close();
  finish(catalog());
  await assert.rejects(pending, /closed/);
  assert.equal(calls, 1);
  const unused = createFinalView(options({ listTools() { calls++; } }));
  unused.close();
  await assert.rejects(unused.restore(request()), /not available/);
  assert.equal(calls, 1);
});
