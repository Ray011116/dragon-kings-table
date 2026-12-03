import { adviseMove, chooseMove } from "./engine";
import { readPosition, type Color } from "./shogi";
import { analyzeMate, analyzePuzzleReply } from "./tsume";
import type { Difficulty } from "./game";

export type EngineRequest =
  | { kind: "cpu"; sfen: string; level: Difficulty; budget?: number }
  | { kind: "advice"; sfen: string; budget: number }
  | { kind: "mate" | "tsume-reply"; sfen: string; attacker: Color; plies: number };

self.addEventListener("message", (event: MessageEvent<EngineRequest>) => {
  try {
    const request = event.data;
    const position = readPosition(request.sfen);
    self.postMessage({
      value: request.kind === "cpu"
        ? chooseMove(position, request.level, request.budget)
        : request.kind === "advice" ? adviseMove(position, request.budget)
          : request.kind === "tsume-reply" ? analyzePuzzleReply(position, request.attacker, request.plies)
          : analyzeMate(position, request.attacker, request.plies),
    });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "计算失败" });
  }
});
