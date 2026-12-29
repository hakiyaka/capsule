'use strict';
// This intentionally does not read the hook input, start another process,
// call a legacy hook, access files, or supply tool permissions/updated input.
// It supplies static, approval-neutral SessionStart guidance only.
process.stdout.write(JSON.stringify({
  hookSpecificOutput:{
    hookEventName:'SessionStart',
    additionalContext:'Capsule CLI is available on this machine if separately installed. Use normal approved tools and targeted commands first. For explicitly chosen nonsensitive completed terminal output, capsule-run view can provide a bounded preview with optional exact expand. Do not change permissions or rerun commands to recover prior output. Use capsule-run --help for its limits.'
  }
})+'\n');
