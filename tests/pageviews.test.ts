import assert from "node:assert/strict";
import test from "node:test";
import { allowedOrigin, parsePageView } from "../lib/pageviews.ts";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
const body = (o: unknown) => JSON.stringify(o);

test("site comes from the origin, not the body", () => {
  const v = parsePageView("https://www.gwatson.ca", UA, body({ path: "/resume", site: "solocinema", ref: "", nv: true }));
  assert.deepEqual(v, { site: "gwatson", path: "/resume", referrerHost: "", newVisitor: true });
  assert.equal(parsePageView("https://solocinema.vercel.app", UA, body({ path: "/solocinema" }))?.site, "solocinema");
});

test("unknown origins, bots and junk are dropped", () => {
  assert.equal(parsePageView("https://evil.example", UA, body({ path: "/" })), null);
  assert.equal(parsePageView(null, UA, body({ path: "/" })), null);
  assert.equal(parsePageView("https://gwatson.ca", "Googlebot/2.1", body({ path: "/" })), null);
  assert.equal(parsePageView("https://gwatson.ca", "curl/8.4.0", body({ path: "/" })), null);
  assert.equal(parsePageView("https://gwatson.ca", null, body({ path: "/" })), null);
  assert.equal(parsePageView("https://gwatson.ca", UA, "not json"), null);
  assert.equal(parsePageView("https://gwatson.ca", UA, body({ path: "https://x.com/" })), null);
});

test("paths lose query strings, fragments and trailing slashes", () => {
  const p = (path: string) => parsePageView("https://gwatson.ca", UA, body({ path }))?.path;
  assert.equal(p("/resume/?utm=x#top"), "/resume");
  assert.equal(p("/"), "/");
  assert.equal(p("/" + "a".repeat(500))?.length, 200);
});

test("referrer keeps only an outside host", () => {
  const r = (ref: string, origin = "https://gwatson.ca") => parsePageView(origin, UA, body({ path: "/", ref }))?.referrerHost;
  assert.equal(r("https://www.linkedin.com/in/someone?x=1"), "linkedin.com");
  assert.equal(r("https://www.gwatson.ca/resume"), "");
  assert.equal(r("https://solocinema.vercel.app/solocinema", "https://solocinema.vercel.app"), "");
  assert.equal(r("not a url"), "");
});

test("non-true nv is not a new visitor", () => {
  assert.equal(parsePageView("https://gwatson.ca", UA, body({ path: "/", nv: "yes" }))?.newVisitor, false);
});

test("CORS only for the two sites", () => {
  assert.equal(allowedOrigin("https://gwatson.ca"), "https://gwatson.ca");
  assert.equal(allowedOrigin("https://evil.example"), null);
});
