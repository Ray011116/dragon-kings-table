import { chooseMove } from "./engine";
import { readPosition, type Color } from "./shogi";
import { analyzeMate } from "./tsume";
import type { Difficulty } from "./game";

export type EngineRequest =
  | { kind: "cpu"; sfen: string; level: Difficulty; budget?: number }
  | { kind: "mate"; sfen: string; attacker: Color; plies: number };

self.addEventListener("message", (event: MessageEvent<EngineRequest>) => {
  try {
    const request = event.data;
    const position = readPosition(request.sfen);
    self.postMessage({
      value: request.kind === "cpu"
        ? chooseMove(position, request.level, request.budget)
        : analyzeMate(position, request.attacker, request.plies),
    });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "计算失败" });
  }
});
