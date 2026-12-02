import { InitialPositionSFEN } from "../src/shogi";

export const engineFixtures = [
  { name: "opening", sfen: InitialPositionSFEN.STANDARD },
  { name: "opening exchange", sfen: "lnsgkg1nl/1r4s2/p1ppppppp/9/1p5P1/2P6/PP1PPPP1P/7R1/LNSGKGSNL b Bb 9" },
  { name: "many drops", sfen: "4k4/3g1g3/4p4/9/9/9/4P4/3G1G3/4K4 b RBS2N2L8Prb3s2n2l8p 1" },
  { name: "mate in one", sfen: "4k4/9/3G1G3/9/9/9/9/9/4K4 b R 1" },
];
