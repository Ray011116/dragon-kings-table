import assert from "node:assert/strict";
import { test } from "node:test";
import { actionLimit, decodeMessage, deskForRoom, encodeMessage, roomCode, type MatchState } from "../src/lan/protocol";

const state: MatchState = { id: "00000000-0000-4000-8000-000000000001", host: "second", revision: 4,
  actions: [["first", "play:180"], ["second", "pass"]], undo: "first" };

test("friend room codes normalize and select the correct board", () => {
  assert.equal(roomCode(" s4286 "), "S-4286");
  for (const [code, desk] of [["S-4286", "shogi"], ["G-0199", "go"], ["C-9009", "chess"], ["X-9999", "xiangqi"]])
    assert.equal(deskForRoom(roomCode(code!)!), desk);
  for (const input of ["M-1234", "S-1", "X00112", "G-１２３４", "C+0234", "S-4 286"])
    assert.equal(roomCode(input), undefined);
});

test("LAN sync round-trips bounded histories and rejects invalid wire data", () => {
  const maximum = { ...state, actions: Array.from({ length: actionLimit }, () => ["first", "a".repeat(28)] as const)
    .map(([side, action]): MatchState["actions"][number] => [side, action]) };
  assert.deepEqual(decodeMessage(encodeMessage({ type: "state", state })), { type: "state", state });
  assert.deepEqual(decodeMessage(encodeMessage({ type: "state", state: maximum })), { type: "state", state: maximum });
  for (const invalid of [{ ...state, host: "spectator" }, { ...state, revision: -1 }, { ...state, actions: [["first", "<a>"]] },
    { ...state, actions: [...maximum.actions, ["first", "pass"]] }, { ...state, resigned: true }])
    assert.equal(decodeMessage(JSON.stringify({ type: "state", version: 1, state: invalid })), undefined);
  assert.equal(decodeMessage(JSON.stringify({ type: "ready", version: 2 })), undefined);
  assert.equal(decodeMessage("x".repeat(60_001)), undefined);
  assert.equal(decodeMessage(JSON.stringify({ type: "request", version: 1, id: state.id, revision: 4,
    request: { type: "move", action: "play:180\n" } })), undefined);
});
