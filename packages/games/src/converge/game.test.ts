import { describe, expect, it } from "vitest";
import { botAction } from "../bots.ts";
import { as, host, makeCtx, Table } from "../testkit.ts";
import { type ConvergeState, convergePoints, convergeGame as game } from "./game.ts";

const table = (config: Record<string, number> = {}) => new Table(game, makeCtx(["a", "b", "c"], []), config);
const write = (t: ReturnType<typeof table>, a: string, b: string, c: string) => {
  t.do(as("a", true), { type: "write", text: a });
  t.do(as("b"), { type: "write", text: b });
  t.do(as("c"), { type: "write", text: c });
};

describe("converge", () => {
  it("needs two to eight players", () => {
    expect(game.setup(game.configSchema.parse({}), makeCtx(["a"], [])).ok).toBe(false);
    expect(game.setup(game.configSchema.parse({}), makeCtx("abcdefghi".split(""), [])).ok).toBe(false);
  });

  it("keeps a word hidden until everyone has written, and lets its writer change it", () => {
    const t = table();
    t.do(as("a"), { type: "write", text: "西瓜" });
    expect(t.view("a").myWord).toBe("西瓜");
    expect([t.view("b").myWord, t.view("b").written, t.view("b").history]).toEqual([null, ["a"], []]);
    expect(t.wire("b")).not.toContain("西瓜");
    t.do(as("a"), { type: "write", text: "夏天" });
    t.do(as("b"), { type: "write", text: "月亮" });
    expect(t.wire("c")).not.toContain("夏天");
    t.do(as("c"), { type: "write", text: "火锅" });
    expect(t.view("b").history).toEqual([{ a: "夏天", b: "月亮", c: "火锅" }]);
    expect([t.state.phase, t.view("b").written, t.view("a").myWord]).toEqual(["write", [], null]);
  });

  it("rejects blanks, long words and any word already shown in this round", () => {
    const t = table();
    expect(t.rejects(as("a"), { type: "write", text: "  。 " })).toBe(true);
    expect(t.rejects(as("a"), { type: "write", text: "一二三四五六七八九十一二三" })).toBe(true);
    expect(t.rejects(as("z"), { type: "write", text: "路人" })).toBe(true);
    write(t, "夏天", "月亮", "火锅");
    expect(t.try(as("b"), { type: "write", text: " 夏天！" })).toMatchObject({
      ok: false,
      error: "这个词这一局已经出现过了，换一个",
    });
    expect(t.rejects(as("b"), { type: "write", text: "夜宵" })).toBe(false);
  });

  it("ends the round when the whole table writes the same word, ignoring spaces and punctuation", () => {
    const t = table();
    write(t, "夏天", "月亮", "火锅");
    write(t, "夜宵", "夜宵", "烧烤");
    expect(t.state.phase).toBe("write");
    write(t, "啤酒", " 啤酒 ", "啤酒！");
    expect([t.state.phase, t.state.results]).toEqual(["result", [{ tries: 3, word: "啤酒" }]]);
    expect([t.points("a"), t.points("b"), t.points("c")]).toEqual([3, 3, 3]);
    expect([1, 3, 4, 6, 7, 20].map(convergePoints)).toEqual([3, 3, 2, 2, 1, 1]);
    expect(t.rejects(as("b"), { type: "next" })).toBe(true);
    t.do(host, { type: "next" });
    // A new round starts clean: last round's words may be written again.
    expect([t.state.round, t.state.history, t.state.phase]).toEqual([2, [], "write"]);
    expect(t.rejects(as("a"), { type: "write", text: "啤酒" })).toBe(false);
  });

  it("fails the round at the try limit or when the host gives up, with no points", () => {
    const t = table({ maxTries: 2, rounds: 2 });
    write(t, "一", "二", "三");
    write(t, "四", "五", "六");
    expect([t.state.phase, t.state.results]).toEqual(["result", [{ tries: 2, word: null }]]);
    t.do(host, { type: "next" });
    write(t, "七", "八", "九");
    expect(t.rejects(as("b"), { type: "giveup" })).toBe(true);
    t.do(host, { type: "giveup" });
    expect(t.state.results[1]).toEqual({ tries: 1, word: null });
    t.do(host, { type: "next" });
    expect([t.finished, t.scores]).toEqual([true, []]);
  });

  it("shows a blank for whoever ran out of time, and a blank never matches", () => {
    const t = table({ writeSeconds: 30 });
    expect(t.state.deadlineAt).toBe(31000);
    t.timeout();
    expect([t.state.history, t.state.phase]).toEqual([[{ a: "", b: "", c: "" }], "write"]);
    t.do(as("a"), { type: "write", text: "好" });
    t.timeout();
    expect((t.state as ConvergeState).history[1]).toEqual({ a: "好", b: "", c: "" });
  });

  it("rejects a move made for an earlier step, and the host can end after any round", () => {
    const t = table({ rounds: 0 });
    write(t, "甲", "乙", "丙");
    expect(game.apply(structuredClone(t.state), { type: "write", text: "丁", step: 1 }, as("a"), t.ctx)).toMatchObject({
      ok: false,
      error: "该操作已过期",
    });
    write(t, "同", "同", "同");
    t.do(host, { type: "end" });
    expect(t.finished).toBe(true);
  });

  it("test players write through the normal path and meet on the second try", () => {
    const t = table();
    for (let i = 0; i < 6 && t.state.phase === "write"; i++) {
      const me = t.state.players.find((p) => !t.view(p).written.includes(p)) as string;
      t.do(as(me), botAction("converge", t.view(me), me) as Record<string, unknown>);
    }
    expect(t.state.results).toEqual([{ tries: 2, word: "测试词2" }]);
  });
});
