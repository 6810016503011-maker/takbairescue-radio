import { describe, expect, it } from "vitest";

import { insertMention, mentionQueryAtCursor, splitMentionParts } from "@/lib/chat-mentions";

describe("mention composer helpers", () => {
  it("detects the @ query at the cursor and inserts a name", () => {
    expect(mentionQueryAtCursor("ช่วย @A")).toBe("A");
    expect(mentionQueryAtCursor("hello")).toBeNull();
    expect(insertMention("ช่วย @A", "AI").text).toBe("ช่วย @AI ");
  });

  it("splits highlighted mention parts", () => {
    expect(splitMentionParts("ถึง @สมชาย แล้ว")).toEqual([
      { text: "ถึง ", mention: false },
      { text: "@สมชาย", mention: true },
      { text: " แล้ว", mention: false },
    ]);
  });
});
