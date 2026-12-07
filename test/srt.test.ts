import { describe, expect, it } from "vitest";
import { parseSrt, toSrt } from "../src/core/srt.js";

describe("srt", () => {
  it("parses CRLF, BOM, tags and multi-line text", () => {
    const text = "﻿1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Olá</i>\r\nmundo\r\n\r\n2\r\n00:01:00.250 --> 00:01:01,000\r\nfim\r\n";
    const items = parseSrt(text);
    expect(items).toEqual([
      { id: "s1", start: 1, end: 2.5, text: "Olá\nmundo" },
      { id: "s2", start: 60.25, end: 61, text: "fim" },
    ]);
    expect(parseSrt(toSrt(items))).toEqual(items);
  });
});
