import type { LanSide } from "./board";

export const roomPrefixes = { shogi: "S", go: "G", chess: "C", xiangqi: "X" } as const;
export type LanDesk = keyof typeof roomPrefixes;
export const isLanDesk = (value: unknown): value is LanDesk =>
  typeof value === "string" && Object.hasOwn(roomPrefixes, value);
export const deskForRoom = (code: string): LanDesk | undefined =>
  (Object.keys(roomPrefixes) as LanDesk[]).find(desk => roomPrefixes[desk] === code[0]);
export function roomCode(input: string): string | undefined {
  const match = /^([SGCX])-?([0-9]{4})$/.exec(input.trim().toUpperCase());
  return match ? `${match[1]}-${match[2]}` : undefined;
}

export const otherSide = (side: LanSide): LanSide => side === "first" ? "second" : "first";
export const actionLimit = 1024;
export type LanAction = [LanSide, string];
export interface MatchState {
  id: string;
  host: LanSide;
  revision: number;
  actions: LanAction[];
  undo?: LanSide;
  resigned?: LanSide;
}

export type Request =
  | { type: "move"; action: string }
  | { type: "undo-request" | "undo-accept" | "undo-decline" | "resign" };

export type WireMessage =
  | { type: "ready" | "leave" }
  | { type: "state"; state: MatchState }
  | { type: "request"; id: string; revision: number; request: Request };

const isSide = (value: unknown): value is LanSide => value === "first" || value === "second";
const isRevision = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const isAction = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9:+*_-]{1,28}$/.test(value);

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isMatchState(data: unknown): data is MatchState {
  return Boolean(object(data) && isId(data.id) && isSide(data.host) && isRevision(data.revision) &&
    Array.isArray(data.actions) && data.actions.length <= actionLimit &&
    data.actions.every((action: unknown) => Array.isArray(action) && action.length === 2 &&
      isSide(action[0]) && isAction(action[1])) &&
    (data.undo === undefined || isSide(data.undo)) && (data.resigned === undefined || isSide(data.resigned)));
}

export const encodeMessage = (message: WireMessage): string => JSON.stringify({ version: 1, ...message });

export function decodeMessage(raw: string): WireMessage | undefined {
  if (typeof raw !== "string" || raw.length > 60_000) return;
  try {
    const data: unknown = JSON.parse(raw);
    if (!object(data) || data.version !== 1) return;
    switch (data.type) {
      case "ready": case "leave":
        return { type: data.type };
      case "state":
        if (isMatchState(data.state)) return { type: "state", state: data.state };
        return;
      case "request": {
        const request = data.request;
        if (!isId(data.id) || !isRevision(data.revision) || !object(request)) return;
        const { type } = request;
        if (type === "move" && isAction(request.action))
          return { type: "request", id: data.id, revision: data.revision, request: { type, action: request.action } };
        if (type === "undo-request" || type === "undo-accept" || type === "undo-decline" || type === "resign")
          return { type: "request", id: data.id, revision: data.revision, request: { type } };
        return;
      }
    }
  } catch { /* Malformed input never changes a session. */ }
}
