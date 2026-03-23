// ── Transcript Parser ───────────────────────────────────────────────
//
// Reads the JSONL transcript file produced by `openclaw agent` and
// extracts structured messages, tool calls, and assistant replies.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type {
  TranscriptMessage,
  TranscriptContent,
  ExtractedToolCall,
} from "./types.js";

// ── Path resolution ────────────────────────────────────────────────

function getSessionDir(agentId: string): string {
  return (
    process.env.OPENCLAW_SESSION_DIR ??
    join(homedir(), ".openclaw", "agents", agentId, "sessions")
  );
}

// ── Parse ──────────────────────────────────────────────────────────

/**
 * Parse a transcript JSONL file into structured messages.
 * First tries exact sessionId match, then falls back to finding
 * the most recently modified .jsonl file (active session).
 */
export function parseTranscript(
  sessionId: string,
  agentId: string = "test-bot",
): TranscriptMessage[] {
  const dir = getSessionDir(agentId);

  // Try exact match first
  const exactPath = join(dir, `${sessionId}.jsonl`);
  try {
    return parseJsonlFile(exactPath);
  } catch {
    // Fall through to find active session
  }

  // Also try .reset files for this sessionId (in case it was just reset)
  const files = readdirSync(dir);
  const resetFiles = files
    .filter((f) => f.startsWith(sessionId) && f.includes(".reset."))
    .map((f) => ({
      name: f,
      path: join(dir, f),
      mtime: statSync(join(dir, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  if (resetFiles.length > 0) {
    return parseJsonlFile(resetFiles[0].path);
  }

  // Fallback: find the most recently modified .jsonl file (not .reset, not .lock)
  const activeFiles = files
    .filter(
      (f) =>
        f.endsWith(".jsonl") &&
        !f.includes(".reset.") &&
        !f.includes(".deleted.") &&
        !f.endsWith(".lock"),
    )
    .map((f) => ({
      name: f,
      path: join(dir, f),
      mtime: statSync(join(dir, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  if (activeFiles.length > 0) {
    return parseJsonlFile(activeFiles[0].path);
  }

  throw new Error(`No transcript found for session ${sessionId} in ${dir}`);
}

function parseJsonlFile(filePath: string): TranscriptMessage[] {
  const raw = readFileSync(filePath, "utf-8");
  const lines = raw.split("\n").filter((l) => l.trim().length > 0);
  return lines.map((line) => JSON.parse(line) as TranscriptMessage);
}

// ── Extract Tool Calls ─────────────────────────────────────────────

/**
 * Extract all tool calls from transcript messages.
 * Pairs toolCall entries with their subsequent toolResult entries
 * using toolCallId for precise matching.
 */
export function extractToolCalls(
  messages: TranscriptMessage[],
): ExtractedToolCall[] {
  const calls: ExtractedToolCall[] = [];
  /** Map toolCallId → index in calls array for precise result matching */
  const idToIndex = new Map<string, number>();

  for (const msg of messages) {
    if (!msg.message) continue;

    // assistant messages contain toolCall entries
    if (msg.message.role === "assistant" && Array.isArray(msg.message.content)) {
      for (const part of msg.message.content as TranscriptContent[]) {
        if (part.type === "toolCall" && "name" in part) {
          const idx = calls.length;
          calls.push({
            name: part.name,
            arguments: part.arguments ?? {},
          });
          if (part.toolCallId) {
            idToIndex.set(part.toolCallId, idx);
          }
        }
      }
    }

    // toolResult messages — match by toolCallId when available, fall back to last pending
    if (msg.message.role === "toolResult" && Array.isArray(msg.message.content)) {
      const content = msg.message.content as Array<{
        type: string;
        text?: string;
        toolCallId?: string;
      }>;
      const resultText = content
        .filter(
          (c): c is { type: string; text: string } =>
            c.type === "text" && !!c.text,
        )
        .map((c) => c.text)
        .join("\n");

      // Try to find toolCallId from the message-level or content-level field
      const toolCallId = (msg.message as Record<string, unknown>)
        .toolCallId as string | undefined;

      let matched = false;
      if (toolCallId && idToIndex.has(toolCallId)) {
        calls[idToIndex.get(toolCallId)!].result = resultText;
        matched = true;
      }

      if (!matched) {
        // Fallback: assign to the last call without a result
        const pending = calls.findLast((c) => c.result === undefined);
        if (pending) {
          pending.result = resultText;
        }
      }
    }
  }

  return calls;
}

// ── Extract Assistant Reply ────────────────────────────────────────

/**
 * Get the last assistant text reply from the transcript.
 */
export function getAssistantReply(
  messages: TranscriptMessage[],
): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.message?.role !== "assistant") continue;
    if (typeof msg.message.content === "string") {
      return msg.message.content;
    }
    if (Array.isArray(msg.message.content)) {
      const textParts = (msg.message.content as TranscriptContent[])
        .filter(
          (c): c is { type: "text"; text: string } =>
            c.type === "text" && "text" in c,
        )
        .map((c) => c.text);
      if (textParts.length > 0) {
        return textParts.join("\n");
      }
    }
  }
  return null;
}
