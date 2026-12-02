import { Record as KifuRecord, RecordMetadataKey, SpecialMoveType, exportKIF } from "tsshogi";
import type { Replay } from "./replay";
import { BLACK, WHITE, resultLabel } from "./shogi";

export function exportOriginalKifu(replay: Replay): string {
  const game = replay.record;
  const record = new KifuRecord(replay.original[0]!.position);
  const metadata = record.metadata;
  metadata.setStandardMetadata(RecordMetadataKey.TITLE, "竜王の卓");
  metadata.setStandardMetadata(RecordMetadataKey.BLACK_NAME, game.mode === "local" ? "先手" : game.human === BLACK ? "対局者" : "CPU");
  metadata.setStandardMetadata(RecordMetadataKey.WHITE_NAME, game.mode === "local" ? "後手" : game.human === WHITE ? "対局者" : "CPU");
  metadata.setStandardMetadata(RecordMetadataKey.START_DATETIME, new Date(game.startedAt).toISOString());
  if (game.finishedAt !== undefined) metadata.setStandardMetadata(RecordMetadataKey.END_DATETIME, new Date(game.finishedAt).toISOString());
  if (game.timed) metadata.setStandardMetadata(RecordMetadataKey.TIME_LIMIT, "10分 + 30秒");
  metadata.setStandardMetadata(RecordMetadataKey.NOTE, resultLabel(game.result));

  for (const frame of replay.original.slice(1)) {
    if (!frame.move || !record.append(frame.move)) throw new Error("无法导出这份棋谱");
    if (frame.ply?.elapsedMs !== undefined) record.current.setElapsedMs(frame.ply.elapsedMs);
  }
  const end = {
    mate: SpecialMoveType.MATE,
    blocked: undefined,
    resign: SpecialMoveType.RESIGN,
    timeout: SpecialMoveType.TIMEOUT,
    repetition: SpecialMoveType.REPETITION_DRAW,
    perpetual: game.result.winner === record.position.color ? SpecialMoveType.FOUL_WIN : SpecialMoveType.FOUL_LOSE,
    declaration: game.result.winner ? SpecialMoveType.ENTERING_OF_KING : SpecialMoveType.DRAW,
    invalidDeclaration: SpecialMoveType.FOUL_LOSE,
    impasse: SpecialMoveType.IMPASS,
  }[game.result.reason];
  if (end) record.append(end);
  return exportKIF(record, { returnCode: "\r\n", comment: "KIF version=2.0 encoding=UTF-8" });
}
