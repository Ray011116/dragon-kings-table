export type LanSide = "first" | "second";

export interface LanBoard {
  /** Restore a fresh standard board before replaying an agreed move history. */
  reset(): void;
  /** Accept a legal action from the given seat or leave the position unchanged. */
  apply(side: LanSide, action: string): boolean;
  status(): { text: string; ended: boolean };
  /** Render from the chosen seat, with input disabled whenever the session is paused. */
  render(root: HTMLElement, side: LanSide, interactive: boolean, play: (action: string) => void): void;
  /** Return a snapshot compatible with the table's existing library. */
  snapshot(id: string, resigned?: LanSide): string;
}
