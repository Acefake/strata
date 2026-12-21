import { expect, it } from "vitest";
import { appendFollowUp, renderFollowUps } from "./followUp";

const suggestion = '<FollowUp label="想让我先帮你盘点一下电脑桌面或常用目录吗？" query="帮我看看本机桌面（~/Desktop）里都有哪些文件和文件夹"/>';
const render = (s: string, streaming = false) =>
  renderFollowUps(s, streaming, text => text, ({ label, query }) => "[" + label + "|" + query + "]");

it("renders the standalone suggestion from the desktop reply and keeps surrounding prose", () => {
  expect(render("说明\n" + suggestion + "\n后文")).toBe("说明[想让我先帮你盘点一下电脑桌面或常用目录吗？|帮我看看本机桌面（~/Desktop）里都有哪些文件和文件夹]后文");
  expect(render(suggestion + "\n<FollowUp query='b' label='a' />")).toMatch(/\]\[a\|b\]$/);
});

it("renders ElicitationsGroup message and Elicitation buttons", () => {
  const grouped = [
    "正文",
    '<ElicitationsGroup message="可以从这几个方向开始：">',
    '  <Elicitation label="测试提示词" query="帮我设计提示词"/>',
    '  <Elicitation query="演示概念" label="交互演示" />',
    "</ElicitationsGroup>",
  ].join("\n");
  expect(render(grouped)).toBe("正文可以从这几个方向开始：[测试提示词|帮我设计提示词][交互演示|演示概念]");
  expect(render("<ElicitationsGroup>\n<Elicitation label='a' query='b'/>\n</ElicitationsGroup>")).toBe("[a|b]");
});

it("withholds a streaming tag and leaves examples and unsupported markup alone", () => {
  expect(render('说明\n<FollowUp label="abc', true)).toBe("说明");
  expect(render('说明\n<ElicitationsGroup message="abc', true)).toBe("说明");
  expect(render('说明\n<Elicitation label="abc', true)).toBe("说明");
  expect(render("说明\n</ElicitationsGroup", true)).toBe("说明");
  for (const example of [
    "示例 " + suggestion,
    '<FollowUp label="abc"',
    '<FollowUp label="a" query="b" onclick="alert(1)"/>',
    '<ElicitationsGroup message="a" onclick="alert(1)">',
    '<Elicitation label="a" query="b" onclick="alert(1)"/>',
  ]) {
    expect(render(example)).toBe(example);
  }
});

it("keeps drafts and does not duplicate a suggestion", () => {
  expect(appendFollowUp("", "测试")).toBe("测试");
  expect(appendFollowUp("已有草稿", "测试")).toBe("已有草稿\n测试");
  expect(appendFollowUp("已有草稿\n测试", "测试")).toBe("已有草稿\n测试");
});
