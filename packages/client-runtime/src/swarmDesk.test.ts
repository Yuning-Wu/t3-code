import { describe, expect, it } from "vite-plus/test";

import { normalizeSwarmUrl, swarmLinks } from "./swarmDesk.ts";

describe("independent Swarm web links", () => {
  it("preserves a deployment subpath without adding T3 state or credentials", () => {
    const input = "  HTTPS://DESK.EXAMPLE:8443/work/swarm/ ";
    expect(swarmLinks(input).map(({ href }) => href)).toEqual([
      "https://desk.example:8443/work/swarm/",
      "https://desk.example:8443/work/swarm/#assistant",
    ]);
    expect(normalizeSwarmUrl("https://desk.example/tasks")).toBe("https://desk.example/tasks");
  });

  it("allows clearing the device preference and hides links while unconfigured", () => {
    expect(normalizeSwarmUrl(" ")).toBe("");
    expect(swarmLinks("")).toEqual([]);
    expect(swarmLinks(null)).toEqual([]);
  });

  it.each([
    "http://desk.example",
    "javascript:alert(1)",
    "//desk.example",
    "https:desk.example",
    "https:///desk.example",
    "https://",
    "https://desk.example:badport",
    "https://user:password@desk.example",
    "https://name@desk.example",
    "https://@desk.example",
    "https://desk.example/?key=example",
    "https://desk.example#assistant",
    "https://desk.example?",
    "https://desk.example#",
    "https://desk.example\\@other.example",
    "https://desk.exa\nmple",
    "https://desk.example/path\u0000",
  ])("rejects unsafe input both at save time and when reading %s", (input) => {
    expect(normalizeSwarmUrl(input)).toBeNull();
    expect(swarmLinks(input)).toEqual([]);
  });
});
