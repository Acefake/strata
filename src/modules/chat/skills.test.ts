import { describe, expect, it } from "vitest";
import {
  availableSkills,
  defaults,
  documentFor,
  githubPath,
  instruction,
  parseSkill,
  safeFile,
} from "./skills";

describe("chat skills", () => {
  const template = {
    id: "custom",
    shortcut: "demo",
    title: '标题 "A"',
    content: "正文",
  };
  const skill = {
    ...template,
    description: "测试",
    source: "本地",
    server: "tool",
    files: { "references/a.md": "示例", "scripts/a.js": "ignored" },
  };
  it("reads metadata from a Windows Markdown file", () => {
    const text = documentFor(template, "描述").replace(/\n/g, "\r\n");
    expect(parseSkill("\uFEFF" + text)).toEqual({
      shortcut: "demo",
      title: template.title,
      description: "描述",
      content: "正文",
    });
  });
  it("preserves templates and excludes disabled and unavailable skills", () => {
    const ids = availableSkills([template], [], {
      ...defaults,
      custom: [skill],
      disabled: ["write"],
    }).map((s) => s.id);
    expect(ids).toContain("tpl:custom");
    expect(ids).not.toContain("write");
    expect(ids).not.toContain("custom");
  });
  it("only includes explicit references with a configured service", () => {
    expect(() => instruction(skill, [])).toThrow();
    const text = instruction(skill, [
      { id: "tool", name: "测试工具", enabled: true },
    ]);
    expect(text).toContain("示例");
    expect(text).not.toContain("ignored");
  });
  it("restricts import locations", () => {
    expect(githubPath("https://github.com/example/repo/tree/main/demo")).toBe(
      "example/repo/main/demo/SKILL.md",
    );
    expect(() => githubPath("https://github.com.example.org/a/b")).toThrow();
    for (const file of ["../a", "C:/a", "/a", "__proto__", "a\\b"])
      expect(safeFile(file)).toBe(false);
  });
});
