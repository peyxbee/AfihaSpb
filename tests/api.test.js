import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { api } from "../js/account.js";

const json = value => new Response(JSON.stringify(value));
const limited = () => new Response(null, {status: 429});

function controlledFetch(t) {
  const started = [];
  const pending = new Map();
  let active = 0;
  let peak = 0;
  t.mock.method(globalThis, "fetch", url => {
    started.push(url);
    peak = Math.max(peak, ++active);
    return new Promise((resolve, reject) => pending.set(url, {
      finish() { active--; resolve(json(url)); },
      fail() { active--; reject(new Error("network")); },
    }));
  });
  return { started, pending, get peak() { return peak; } };
}

test("ограничивает параллельность, включая чтение тела ответа", async t => {
  let calls = 0;
  const bodies = [];
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return {ok: true, status: 200, json: () => new Promise(resolve => bodies.push(resolve))};
  });
  const requests = ["a", "b", "c"].map(path => api(path));
  await setImmediate();
  assert.equal(calls, 2);
  bodies[0](1);
  await setImmediate();
  assert.equal(calls, 3);
  bodies[1](2);
  bodies[2](3);
  assert.deepEqual(await Promise.all(requests), [1, 2, 3]);
});

test("запускает ожидающие запросы по FIFO, даже после сетевой ошибки", async t => {
  const {started, pending} = controlledFetch(t);
  const a = assert.rejects(api("a"), /network/);
  const rest = ["b", "c", "d"].map(path => api(path));
  await setImmediate();
  assert.deepEqual(started, ["/api/a", "/api/b"]);
  pending.get("/api/a").fail();
  await setImmediate();
  assert.deepEqual(started, ["/api/a", "/api/b", "/api/c"]);
  pending.get("/api/c").finish();
  await setImmediate();
  assert.deepEqual(started, ["/api/a", "/api/b", "/api/c", "/api/d"]);
  pending.get("/api/d").finish();
  pending.get("/api/b").finish();
  await Promise.all([a, ...rest]);
});

test("повторяет 429 с задержками 250 и 500 мс и освобождает слот", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  let attempts = 0;
  let finish;
  t.mock.method(globalThis, "fetch", async url => {
    if (url.endsWith("/held")) return new Promise(resolve => { finish = resolve; });
    if (url.endsWith("/retry") && ++attempts < 3) return limited();
    return json(url);
  });
  const held = api("held");
  const retry = api("retry");
  assert.equal(await api("other"), "/api/other");
  t.mock.timers.tick(249);
  await setImmediate();
  assert.equal(attempts, 1);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.equal(attempts, 2);
  t.mock.timers.tick(499);
  await setImmediate();
  assert.equal(attempts, 2);
  t.mock.timers.tick(1);
  assert.equal(await retry, "/api/retry");
  finish(json(null));
  await held;
});

test("прекращает запрос после трёх попыток и сохраняет статус 429", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const fetchMock = t.mock.method(globalThis, "fetch", async () => limited());
  const rejected = assert.rejects(api("limited"), {status: 429});
  await setImmediate();
  t.mock.timers.tick(250);
  await setImmediate();
  t.mock.timers.tick(500);
  await rejected;
  assert.equal(fetchMock.mock.callCount(), 3);
});

test("возвращает null для не-JSON и пустых ответов и сохраняет статус ошибки", async t => {
  const responses = [
    new Response("{"),
    new Response("<html>Привет</html>"),
    new Response(null),
    {ok: true, status: 204, json: () => assert.fail("204 не должен читаться")},
    new Response("<html>Ошибка</html>", {status: 502}),
    new Response(null, {status: 404}),
    new Response('{"detail":"Неверный ввод"}', {status: 422}),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  for (let i = 0; i < 4; i++) assert.equal(await api("example"), null);
  await assert.rejects(api("example"), {status: 502, message: /HTTP 502/});
  await assert.rejects(api("example"), {status: 404, message: /HTTP 404/});
  await assert.rejects(api("example"), {status: 422, message: "Неверный ввод"});
});
