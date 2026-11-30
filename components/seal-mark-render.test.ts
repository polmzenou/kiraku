import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SealMark } from "./SealMark";

it("garde le bonnet décoratif et facultatif sur le sceau", () => {
  const plain = renderToStaticMarkup(createElement(SealMark, { glyphs: "気楽" }));
  const festive = renderToStaticMarkup(createElement(SealMark, { glyphs: "気楽", hat: true }));
  expect(plain).not.toContain("<svg");
  expect(festive).toContain('class="seal-hat');
  expect(festive).toContain("noel:block");
  expect(festive).toContain('aria-hidden="true"');
});
