import { Channel, invoke } from "@tauri-apps/api/core";
import { escapeHTML } from "../board-ui";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import type { LanBoard, LanSide } from "./board";
import {
  actionLimit, decodeMessage, deskForRoom, encodeMessage, otherSide, roomCode,
  type LanDesk, type MatchState, type Request, type WireMessage,
} from "./protocol";
import "./room.css";

type Role = "host" | "guest";
type LanEvent = { type: "connected"; check: string; desk: LanDesk } |
  { type: "disconnected" } | { type: "message"; data: string } | { type: "error"; message: string };
type Room = { code: string; address?: string };

const loaders = {
  shogi: () => import("./shogi-board"),
  go: () => import("../variants/go/lan-board"),
  chess: () => import("../variants/chess/lan-board"),
  xiangqi: () => import("../variants/xiangqi/lan-board"),
};
const recordLoaders = {
  go: () => import("../variants/go"),
  chess: () => import("../variants/chess"),
  xiangqi: () => import("../variants/xiangqi"),
};
const sideNames: Record<LanDesk, Record<LanSide, string>> = {
  shogi: { first: "先手", second: "后手" },
  go: { first: "黑棋", second: "白棋" },
  chess: { first: "白方", second: "黑方" },
  xiangqi: { first: "红方", second: "黑方" },
};
const button = (action: string, title: string, disabled = false) =>
  `<button type="button" class="button" data-lan="${action}"${disabled ? " disabled" : ""}>${title}</button>`;

export class LanRoom {
  private root?: HTMLElement;
  private desk: LanDesk = "shogi";
  private role?: Role;
  private board?: LanBoard;
  private connection?: Room;
  private match?: MatchState;
  private generation = 0;
  private command = Promise.resolve();
  private live = false;
  private verified = false;
  private peerVerified = false;
  private peerLeft = false;
  private pending = false;
  private verification = "";
  private notice = "";
  private joinDraft = "";
  private addressDraft = "";
  private saved: "idle" | "writing" | "done" | "failed" = "idle";
  private confirm?: "leave" | "resign";
  private changeDesk?: (desk: LanDesk) => void;

  get inRoom() { return this.role !== undefined; }

  mount(root: HTMLElement, desk: LanDesk, changeDesk: (desk: LanDesk) => void) {
    this.root = root;
    if (!this.inRoom) this.desk = desk;
    this.changeDesk = changeDesk;
    root.onclick = event => {
      if (!(event.target instanceof Element)) return;
      const action = event.target.closest<HTMLButtonElement>("button[data-lan]")?.dataset.lan;
      if (action) this.handle(action);
    };
    root.oninput = event => {
      if (!(event.target instanceof HTMLInputElement)) return;
      if (event.target.name === "lan-code") this.joinDraft = event.target.value;
      if (event.target.name === "lan-address") this.addressDraft = event.target.value;
    };
    root.onsubmit = event => {
      if (!(event.target instanceof HTMLFormElement) || !event.target.matches("[data-lan-form]")) return;
      event.preventDefault();
      if (event.target.dataset.lanForm === "join") {
        const code = roomCode(this.joinDraft);
        const target = code && deskForRoom(code);
        if (target && code) this.start("guest", target, code, this.addressDraft.trim() || undefined);
        else this.show("请输入有效的房间码，例如 S-4286。");
      } else if (this.role === "host" && this.live && this.verified && this.peerVerified && !this.match) {
        const side = new FormData(event.target).get("side") === "second" ? "second" : "first";
        this.match = { id: crypto.randomUUID(), host: side, actions: [], revision: 0 };
        this.sync();
        this.show("");
      }
    };
    this.render();
  }

  explainNavigation() {
    this.show("请先离开当前房间，再切换到其他页面。");
  }

  back(): boolean {
    if (!this.inRoom || this.saved === "writing") return this.inRoom;
    this.handle(this.confirm ? "cancel-confirm" : "leave");
    return true;
  }

  unmount() {
    this.root = undefined;
    this.changeDesk = undefined;
  }

  private start(role: Role, desk: LanDesk, code?: string, address?: string) {
    if (this.inRoom) return;
    const generation = ++this.generation;
    this.role = role;
    this.desk = desk;
    this.notice = "";
    this.render();
    this.command = this.command.then(async () => {
      try {
        const { createLanBoard } = await loaders[desk]();
        if (this.generation !== generation) return;
        this.board = createLanBoard();
        await invoke("lan_request_access");
        if (this.generation !== generation) return;
        const channel = new Channel<LanEvent>(event => {
          if (this.generation === generation) this.event(event);
        });
        const room = await invoke<Room>("lan_start", { role, code, desk, address, channel });
        if (this.generation === generation) {
          this.connection = room;
          this.render();
        }
      } catch (error) {
        if (this.generation !== generation) return;
        await invoke("lan_stop").catch(() => {});
        await invoke("lan_release_access").catch(() => {});
        if (this.generation === generation) {
          this.role = undefined;
          this.show(String(error));
        }
      }
    });
  }

  private leave(notify: boolean) {
    const canNotify = notify && this.live;
    ++this.generation;
    this.role = this.connection = this.board = this.match = this.confirm = undefined;
    this.live = this.verified = this.peerVerified = this.peerLeft = this.pending = false;
    this.saved = "idle";
    this.verification = "";
    this.command = this.command.then(async () => {
      if (canNotify) await invoke("lan_send", { data: encodeMessage({ type: "leave" }) }).catch(() => {});
      await invoke("lan_stop").catch(() => {});
      await invoke("lan_release_access").catch(() => {});
    });
    this.show("");
  }

  private show(notice: string) {
    this.notice = notice;
    this.render();
  }

  private event(event: LanEvent) {
    switch (event.type) {
      case "connected":
        if (event.desk !== this.desk) {
          this.leave(false);
          this.show("房间棋种和短码不一致。");
          return;
        }
        this.live = true;
        this.verification = event.check;
        if (this.verified) this.send({ type: "ready" });
        this.changeDesk?.(this.desk);
        this.show("");
        break;
      case "disconnected":
        this.live = this.pending = false;
        this.show(this.peerLeft ? "对方已离开房间。" : "连接中断，正在尝试重连。");
        break;
      case "message": {
        const message = decodeMessage(event.data);
        if (message) this.receive(message);
        break;
      }
      case "error":
        this.show(event.message);
        break;
    }
  }

  private send(message: WireMessage) {
    const generation = this.generation;
    void invoke("lan_send", { data: encodeMessage(message) }).catch(error => {
      if (generation !== this.generation) return;
      this.pending = false;
      this.show(String(error));
    });
  }

  private receive(message: WireMessage) {
    if (message.type === "leave") {
      this.live = this.pending = false;
      this.peerLeft = true;
      this.show("对方已离开房间。");
      return;
    }
    if (message.type === "ready") {
      this.peerVerified = true;
      if (this.role === "host" && this.verified) this.sync();
      this.render();
      return;
    }
    if (!this.verified || !this.peerVerified || !this.board) return;

    if (message.type === "request" && this.role === "host" && this.match) {
      if (this.match.id === message.id && this.match.revision === message.revision)
        this.apply(otherSide(this.match.host), message.request);
      this.sync();
      return;
    }
    if (message.type !== "state" || this.role !== "guest") return;
    const incoming = message.state;
    const previous = this.match;
    if (previous && (previous.id !== incoming.id || previous.host !== incoming.host || previous.revision > incoming.revision)) return;
    if (previous?.revision === incoming.revision) {
      this.pending = false;
      this.render();
      return;
    }
    if (!this.restore(incoming.actions, previous?.actions)) {
      if (previous) this.restore(previous.actions);
      this.pending = false;
      this.show("两端棋局无法同步，请确认使用相同版本后重新建房。");
      return;
    }
    this.match = incoming;
    this.pending = false;
    this.show("");
    this.save();
  }

  private restore(actions: MatchState["actions"], previous?: MatchState["actions"]) {
    const board = this.board!;
    const append = previous && previous.length <= actions.length &&
      previous.every(([side, action], index) => side === actions[index]?.[0] && action === actions[index]?.[1]);
    if (!append) board.reset();
    return actions.slice(append ? previous.length : 0).every(([side, action]) => board.apply(side, action));
  }

  private apply(seat: LanSide, request: Request) {
    const state = this.match;
    if (!state || !this.board || state.resigned || this.board.status().ended) return;
    let accepted = false;
    if (request.type === "move") {
      if (!state.undo && state.actions.length < actionLimit && this.board.apply(seat, request.action)) {
        state.actions.push([seat, request.action]);
        accepted = true;
      }
    } else if (request.type === "resign") {
      state.resigned = seat;
      state.undo = undefined;
      accepted = true;
    } else if (request.type === "undo-request" && !state.undo && state.actions.length) {
      state.undo = seat;
      accepted = true;
    } else if ((request.type === "undo-accept" || request.type === "undo-decline") && state.undo && seat !== state.undo) {
      if (request.type === "undo-accept") {
        state.actions.pop();
        this.restore(state.actions);
      }
      state.undo = undefined;
      accepted = true;
    }
    if (accepted) {
      state.revision++;
      this.show("");
      this.save();
    } else if (seat === this.match?.host) this.show("当前不能执行该操作。");
  }

  private request(request: Request) {
    if (!this.match || !this.live || !this.verified || !this.peerVerified || this.pending) return;
    if (this.role === "host") {
      this.apply(this.match.host, request);
      this.sync();
    } else {
      const { id, revision } = this.match;
      this.pending = true;
      this.send({ type: "request", id, revision, request });
      this.render();
    }
  }

  private sync() {
    if (this.match && this.live) this.send({ type: "state", state: this.match });
  }

  private save() {
    if (!this.board || !this.match || (!this.match.resigned && !this.board.status().ended) ||
        (this.saved !== "idle" && this.saved !== "failed")) return;
    const { id, resigned } = this.match;
    const generation = this.generation;
    const desk = this.desk;
    const snapshot = this.board.snapshot(id, resigned);
    this.saved = "writing";
    this.render();
    void (desk === "shogi"
      ? invoke("save_game", { snapshot, expectedRevision: -1 })
      : recordLoaders[desk]().then(game => invoke("store_table_record", {
        variant: desk, snapshot, info: { ...game.describeRecord(snapshot), title: "好友联机", finished: true },
      }))).then(() => {
      if (this.generation !== generation) return;
      this.saved = "done";
      this.render();
    }).catch(error => {
      if (this.generation !== generation) return;
      this.saved = "failed";
      this.show("棋谱保存失败。 " + String(error));
    });
  }

  private handle(action: string) {
    switch (action) {
      case "host": this.start("host", this.desk); break;
      case "verify":
        if (!this.live) break;
        this.verified = true;
        this.send({ type: "ready" });
        if (this.role === "host" && this.peerVerified) this.sync();
        this.render();
        break;
      case "copy":
        if (this.connection) void writeText(this.connection.code).then(() => this.show("已复制房间码。"))
          .catch(() => this.show("自动复制失败，可以直接读出房间码。"));
        break;
      case "leave":
        if (this.match && !this.match.resigned && !this.board?.status().ended) {
          this.confirm = "leave";
          this.render();
        } else this.leave(true);
        break;
      case "confirm-leave": this.leave(true); break;
      case "cancel-confirm": this.confirm = undefined; this.render(); break;
      case "undo-request": case "undo-accept": case "undo-decline":
        this.request({ type: action });
        break;
      case "resign": this.confirm = "resign"; this.render(); break;
      case "confirm-resign": this.confirm = undefined; this.request({ type: "resign" }); break;
      case "save": this.save(); break;
    }
  }

  private render() {
    const root = this.root;
    if (!root?.isConnected) return;
    const room = this.connection;
    const seats = sideNames[this.desk];
    const feedback = `<p role="status" class="lan-message">${escapeHTML(this.notice)}</p>`;
    if (!this.role) {
      root.innerHTML = `<div class="lan-lobby"><section class="panel">
        <h2>创建房间</h2><p>一方建房，把房间码告诉同一局域网里的朋友。</p>${button("host", "创建房间")}
        </section><form class="panel" data-lan-form="join"><h2>加入房间</h2>
          <label class="field">房间码<input name="lan-code" maxlength="12" value="${escapeHTML(this.joinDraft)}"
          autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="S-4286" required></label>
          <details><summary>按地址加入</summary><label class="field">房主地址
            <input name="lan-address" value="${escapeHTML(this.addressDraft)}" maxlength="100"
              autocomplete="off" spellcheck="false" placeholder="192.168.1.8:42860"></label></details>
          <button type="submit" class="button primary">加入</button></form></div>${feedback}`;
      return;
    }
    if (!this.match || !this.board) {
      const waiting = this.live
        ? !this.verified ? `<p>双方核对校验码一致后，再确认加入。</p><p class="lan-code">${escapeHTML(this.verification)}</p>
            ${button("verify", "校验码一致，确认连接")}`
          : !this.peerVerified ? "<p>正在等待对方确认。</p>"
            : this.role === "host" ? `<form data-lan-form="start"><label class="field">房主执棋
                <select name="side"><option value="first">${seats.first}</option>
                <option value="second">${seats.second}</option></select></label>
                <button class="button primary" type="submit">开始对局</button></form>`
              : "<p>连接已确认，等待房主开局。</p>"
        : this.peerLeft ? "<p>对方已离开房间。</p>"
          : `<p>${room ? this.role === "host" ? "等待朋友加入" : "正在寻找房主" : "正在准备局域网连接"}…</p>`;
      root.innerHTML = `<section class="panel lan-connection">${room ? `<p>房间码</p>
        <p class="lan-code">${escapeHTML(room.code)}</p>${button("copy", "复制房间码")}
        ${room.address ? `<p>房主地址 <code>${escapeHTML(room.address)}</code></p>` : ""}` : ""}
        ${waiting}${feedback}<div class="actions">${button("leave", "离开房间")}</div></section>`;
      return;
    }
    const match = this.match;
    const perspective = this.role === "host" ? match.host : otherSide(match.host);
    const status = this.board.status();
    const ended = status.ended || Boolean(match.resigned);
    const interactive = this.live && this.peerVerified && !this.pending && !this.confirm && !ended;
    const title = match.resigned
      ? `${seats[match.resigned]}认输，${seats[otherSide(match.resigned)]}胜` : status.text;
    const undo = match.undo === perspective ? "<p>等待对方同意悔棋。</p>" : match.undo
      ? `<p>对方请求悔棋。</p>${button("undo-accept", "同意", !interactive)}${button("undo-decline", "拒绝", !interactive)}`
      : button("undo-request", "请求悔棋", !interactive || !match.actions.length);
    const prompt = !this.confirm ? "" : `<section class="panel" role="group" aria-label="确认操作">
      <p>${this.confirm === "leave" ? "离开会结束本次连接。确定离开？" : "确定认输并结束对局？"}</p>
      <div class="actions">${button("cancel-confirm", "取消")}${button("confirm-" + this.confirm, "确认")}</div></section>`;
    let matchView = root.querySelector<HTMLElement>(".lan-match");
    if (!matchView) {
      root.innerHTML = '<div class="lan-match"><section class="lan-board" data-lan-board></section><aside class="panel"></aside></div>';
      matchView = root.querySelector<HTMLElement>(".lan-match")!;
    }
    matchView.dataset.side = perspective;
    matchView.dataset.revision = String(match.revision);
    matchView.querySelector(":scope > aside")!.innerHTML = `
      <p>你执${seats[perspective]} · ${this.live ? "已连接" : this.peerLeft ? "对方已离开" : "等待重连"}</p>
      <h2>${escapeHTML(title)}</h2>${feedback}${prompt}
      <div class="actions">${ended ? "" : undo + button("resign", "认输", !interactive)}
        ${button("leave", "离开房间", this.saved === "writing")}</div>
      ${this.saved === "done" ? "<p>本局已保存到棋谱。</p>" : this.saved === "failed" ? button("save", "重试保存棋谱") : ""}`;
    this.board.render(matchView.querySelector("[data-lan-board]")!, perspective, interactive && !match.undo, action => {
      this.request({ type: "move", action });
    });
  }
}
