import { spawn } from "node:child_process";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";

let maxSynchronousRequestSeconds = 15;

function outputTail(maxChars) {
  const decoder = new StringDecoder("utf8");
  let tail = "", observedBytes = 0, observedCodeUnits = 0, ended = false;
  function accept(text) {
    observedCodeUnits += text.length;
    tail = (tail + text).slice(-maxChars);
    // Do not retain an isolated low surrogate introduced by a tail cutoff.
    if (/^[\uDC00-\uDFFF]/.test(tail)) tail = tail.slice(1);
  }
  return {
    append(chunk) { if (ended) return; observedBytes += chunk.length; accept(decoder.write(chunk)); },
    finish() {
      if (!ended) { ended = true; accept(decoder.end()); }
      const retainedCodeUnits = tail.length;
      return { text:tail, evidence:{observedBytes,observedCodeUnits,retainedCodeUnits,
        omittedCodeUnits:observedCodeUnits-retainedCodeUnits,truncated:observedCodeUnits>retainedCodeUnits} };
    }
  };
}

function normalizeBudget(value, fallback = 15) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(120, Math.max(1, parsed));
}

export function configureRuntime({ maxSynchronousRequestSeconds: value } = {}) {
  maxSynchronousRequestSeconds = normalizeBudget(value, maxSynchronousRequestSeconds);
  return { maxSynchronousRequestSeconds };
}

export function getRuntimeRequestBudget() {
  return { maxSynchronousRequestSeconds };
}

export function runProcess(program, args = [], options = {}) {
  const {
    cwd,
    timeoutSeconds = 60,
    maxOutputChars = 120000,
    windowsHide = true,
    shell = false,
    env = process.env,
    stdinText = null,
  } = options;

  return new Promise((resolve) => {
    const stdout = outputTail(Math.max(1, maxOutputChars));
    const stderr = outputTail(Math.max(1, maxOutputChars));
    let settled = false;
    let timedOut = false;

    const requestedTimeoutSeconds = Math.max(1, Number(timeoutSeconds) || 1);
    const effectiveTimeoutSeconds = Math.min(
      requestedTimeoutSeconds,
      maxSynchronousRequestSeconds
    );
    const timeoutCapped = effectiveTimeoutSeconds < requestedTimeoutSeconds;

    const child = spawn(program, args, {
      cwd: cwd ? path.resolve(cwd) : undefined,
      windowsHide,
      shell,
      env,
      stdio: [stdinText == null ? "ignore" : "pipe", "pipe", "pipe"],
    });

    if (stdinText != null && child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(String(stdinText), "utf8");
    }

    const withTimeoutEvidence = (result) => ({
      ...result,
      timeoutRequestedSeconds: requestedTimeoutSeconds,
      timeoutEffectiveSeconds: effectiveTimeoutSeconds,
      timeoutCapped,
    });

    const finish = (result) => {
      if (settled) return;
      settled = true;
      const out=stdout.finish(), err=stderr.finish();
      resolve(withTimeoutEvidence({...result,stdout:out.text,stderr:err.text,outputCapture:{complete:!result.timedOut&&!result.error,stdout:out.evidence,stderr:err.evidence}}));
    };

    child.stdout?.on("data", (chunk) => {
      stdout.append(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      stderr.append(chunk);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
      // Do not wait for child "close" after the request budget expires.
      // Descendants can retain inherited stdout/stderr handles and delay close
      // beyond the MCP response budget even after the direct child exits.
      try { child.stdout?.destroy(); } catch {}
      try { child.stderr?.destroy(); } catch {}
      finish({ code: null, signal: null, timedOut: true });
    }, effectiveTimeoutSeconds * 1000);

    child.on("error", (error) => {
      clearTimeout(timer);
      finish({ error: error.message, timedOut });
    });

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      finish({ code, signal, timedOut });
    });
  });
}

export function runPowerShell(command, options = {}) {
  return runProcess(
    "powershell.exe",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      command,
    ],
    options
  );
}

export function formatRunResult(result) {
  const timeoutEvidence = result.timeoutCapped
    ? `\ntimeout_budget: requested=${result.timeoutRequestedSeconds}s effective=${result.timeoutEffectiveSeconds}s capped=true`
    : "";

  const capture = result.outputCapture;
  const truncated = capture?.stdout?.truncated === true || capture?.stderr?.truncated === true;
  const outputEvidence = capture && (truncated || !capture.complete)
    ? "output_capture: complete="+capture.complete+" truncated="+truncated+
      " stdout_omitted_code_units="+capture.stdout.omittedCodeUnits+
      " stderr_omitted_code_units="+capture.stderr.omittedCodeUnits+
      ". Only observed retained output is shown; missing output is not evidence of failure or success."
    : "";
  if (result.error) {
    return `Failed to launch process: ${result.error}${timeoutEvidence}${outputEvidence?"\n"+outputEvidence:""}\n\nstdout:\n${result.stdout || "(empty)"}\n\nstderr:\n${result.stderr || "(empty)"}`;
  }

  return [
    `exit_code: ${result.code ?? "null"}${result.signal ? ` signal=${result.signal}` : ""}${result.timedOut ? " (timed out)" : ""}`,
    ...(timeoutEvidence ? [timeoutEvidence.trim()] : []),
    ...(outputEvidence ? [outputEvidence] : []),
    "",
    "stdout:",
    result.stdout || "(empty)",
    "",
    "stderr:",
    result.stderr || "(empty)",
  ].join("\n");
}
