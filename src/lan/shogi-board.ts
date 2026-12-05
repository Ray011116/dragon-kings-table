import { boardHTML, ranks, type Source } from "../board-ui";
import { commitMove, createGame, endGame, findLegalMove, positionOf, type Game } from "../game";
import { button } from "../match-ui";
import { BLACK, WHITE, Square, handTypes, movesFrom, resultLabel, reverseColor, sideName, type Move } from "../shogi";
import type { LanBoard, LanSide } from "./board";

const colorOf = (side: LanSide) => side === "first" ? BLACK : WHITE;

interface Mount {
  root: HTMLElement;
  side: LanSide;
  interactive: boolean;
  play: (action: string) => void;
}

export function createLanBoard(): LanBoard {
  const freshGame = () => createGame({ mode: "local", human: BLACK, level: "normal", timed: false });
  let game = freshGame();
  let position = positionOf(game);
  let last: Move | undefined;
  let selected: Source | undefined;
  let choices: Move[] = [];
  let mount: Mount | undefined;
  const resignations = new Map<LanSide, Game>();

  function clearInput() {
    selected = undefined;
    choices = [];
  }

  function paint(view: Mount, focus?: string) {
    const { root, side, interactive, play } = view;
    const locked = !interactive || Boolean(game.result) || position.color !== colorOf(side);
    const targets = !locked && selected !== undefined ? movesFrom(position, selected) : [];
    const destination = !locked ? choices[0]?.to : undefined;
    const prompt = destination ? `<div class="actions" role="group" aria-label="选择升变">
      <span>${destination.file}${ranks[destination.rank - 1]} · 选择升变</span>
      ${button("lan-shogi-promote", "升变", { primary: true })}${button("lan-shogi-keep", "不升变")}
      ${button("lan-shogi-cancel", "取消")}</div>` : "";
    root.innerHTML = `<div class="board-zone">${prompt}
      ${boardHTML({ position, bottom: colorOf(side), selected, last, moves: targets, locked: locked || Boolean(destination) })}
      </div>`;
    const surface = root.firstElementChild!;
    surface.querySelector<HTMLButtonElement>(focus ?? "[data-action='lan-shogi-promote']")?.focus({ preventScroll: true });
    const renderedPosition = position;

    function request(move: Move, focusTarget: string) {
      clearInput();
      paint(view, focusTarget);
      play(move.usi);
    }

    surface.addEventListener("click", event => {
      const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-action]") : null;
      if (!target || !surface.contains(target)) return;
      event.stopPropagation();
      if (locked || target.disabled || mount !== view || position !== renderedPosition || root.firstElementChild !== surface) return;
      const { action, index, side: handSide, type } = target.dataset;
      if (destination) {
        const focusTarget = `[data-action="square"][data-index="${destination.index}"]`;
        if (action === "lan-shogi-cancel") {
          choices = [];
          paint(view, focusTarget);
        } else if (action === "lan-shogi-promote" || action === "lan-shogi-keep") {
          const move = choices.find(choice => choice.promote === (action === "lan-shogi-promote"));
          if (move) request(move, focusTarget);
        }
        return;
      }
      if (action === "hand" && handSide === position.color) {
        const piece = handTypes.find(item => item === type);
        if (!piece) return;
        selected = selected === piece ? undefined : piece;
        paint(view, `[data-action="hand"][data-side="${handSide}"][data-type="${piece}"]`);
      } else if (action === "square" && index !== undefined) {
        const square = Square.all[Number(index)];
        if (!square) return;
        const focusTarget = `[data-action="square"][data-index="${square.index}"]`;
        const matching = targets.filter(move => move.to.equals(square));
        if (matching.length === 1) {
          request(matching[0]!, focusTarget);
        } else if (matching.length > 1) {
          choices = matching;
          paint(view);
        } else {
          selected = position.board.at(square)?.color === position.color &&
            !(selected instanceof Square && selected.equals(square)) ? square : undefined;
          paint(view, focusTarget);
        }
      }
    });
  }

  return {
    reset() {
      game = { ...freshGame(), startedAt: game.startedAt };
      position = positionOf(game);
      last = undefined;
      clearInput();
      resignations.clear();
    },
    apply(side, action) {
      if (game.result || position.color !== colorOf(side)) return false;
      const move = findLegalMove(position, action);
      if (!move) return false;
      const next = commitMove(game, position, move, game.turnLeft);
      if (!next) return false;
      game = next;
      position = positionOf(next);
      last = move;
      clearInput();
      resignations.clear();
      return true;
    },
    status() {
      return game.result ? { text: resultLabel(game.result), ended: true }
        : { text: sideName(position.color) + "行棋" + (position.checked ? " · 王手" : ""), ended: false };
    },
    render(root, side, interactive, play) {
      if (mount?.root !== root || mount.side !== side || !interactive || position.color !== colorOf(side) || game.result) {
        clearInput();
      }
      mount = { root, side, interactive, play };
      paint(mount);
    },
    snapshot(id, resigned) {
      if (game.result || resigned === undefined) return JSON.stringify({ ...game, id });
      const result = resignations.get(resigned) ??
        endGame(game, { winner: reverseColor(colorOf(resigned)), reason: "resign" }, game.turnLeft);
      resignations.set(resigned, result);
      return JSON.stringify({ ...result, id });
    },
  };
}
