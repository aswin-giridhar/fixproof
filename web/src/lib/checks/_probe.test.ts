import { it } from "vitest";
import { readFileSync } from "node:fs";
import { a11yVerdict } from "./a11y";
it("probe", async () => {
  const f = (n: string) => readFileSync(`public/fixtures/${n}`, "utf8");
  const v = await a11yVerdict(f("civic-form.html"), f("civic-form.fixed.html"));
  console.log(v.beforeCount, v.afterCount, v.guardOk, "\n" + v.keysBefore.join("\n"));
});
