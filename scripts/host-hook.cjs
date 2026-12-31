"use strict";

// Codex uses continue:false to replace output. Passing it through to Claude
// Code would instead terminate the turn.
function normalize(host, event, input) {
  if (host === "claude") return input;
  const { toolCall, conversationId, cwd, transcriptPath, result, error } = input;
  const value = { session_id: conversationId, cwd, transcript_path: transcriptPath };
  if (event === "userpromptsubmit") {
    if (input.invocationNum > 0 || !input.lastUserInput) return null;
    value.prompt = input.lastUserInput;
  }
  if (event === "stop" && input.fullyIdle === false) return null;
  if (toolCall) {
    const args = toolCall.args || {};
    value.tool_use_id = toolCall.id;
    value.tool_name = toolCall.name;
    value.tool_input = args;
    if (toolCall.name === "run_command") {
      value.tool_name = "Bash";
      value.tool_input = { command: args.CommandLine };
    } else if (toolCall.name === "call_mcp_tool") {
      value.tool_name = `mcp__${args.ServerName}__${args.ToolName}`;
      value.tool_input = args.Arguments || {};
    }
    value.tool_response = result;
    value.error = error;
  }
  return value;
}

// Analyze just stdout for Claude's structured Bash response. Returning a
// summary of the whole JSON object as stdout would duplicate stderr.
function forAnalysis(host, event, input) {
  if (host === "claude" && event === "posttooluse" && input.tool_name === "Bash" &&
      typeof input.tool_response?.stdout === "string") {
    return { ...input, tool_response: input.tool_response.stdout };
  }
  return input;
}

function format(host, event, input, result) {
  const output = result.hookSpecificOutput || {};
  const context = output.additionalContext;
  const replacement = event === "posttooluse" && result.continue === false && result.reason;
  if (host === "antigravity") {
    if (event === "pretooluse" && output.permissionDecision === "deny") {
      return { decision: "deny", reason: output.permissionDecisionReason };
    }
    if (replacement && !input.error && typeof input.tool_response === "string") {
      return { overwriteResult: [replacement, context].filter(Boolean).join("\n") };
    }
    if (context && (event === "sessionstart" || event === "userpromptsubmit")) {
      return { injectSteps: [{ systemMessage: { systemMessage: context } }] };
    }
    return {};
  }

  if (event === "precompact" || event === "stop" || !output.hookEventName) return {};
  const reply = { hookEventName: output.hookEventName };
  if (context) reply.additionalContext = context;
  if (event === "pretooluse") {
    // Installing a plugin does not grant permission to execute a tool.
    if (output.permissionDecision === "deny") {
      reply.permissionDecision = "deny";
      reply.permissionDecisionReason = output.permissionDecisionReason;
    } else if (output.updatedInput) {
      reply.updatedInput = output.updatedInput;
    }
  }
  if (replacement && input.tool_name === "Bash" && typeof input.tool_response?.stdout === "string") {
    reply.updatedToolOutput = { ...input.tool_response, stdout: replacement };
  }
  return Object.keys(reply).length > 1 ? { hookSpecificOutput: reply } : {};
}

module.exports = { normalize, forAnalysis, format };
