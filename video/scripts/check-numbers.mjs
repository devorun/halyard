// Checks what the video shows against its sources: node scripts/check-numbers.mjs
// The robbery (opening scene): every hash on Horizon, the transfers decoded from the transactions, the error code and
// the balance from the RPC (error codes only within its retention window of about a week).
// The panel run: every hash on Horizon (accepted or failed as recorded). The proof figures: docs/proof/.
import { readFileSync } from "node:fs";
import { Asset, Networks, TransactionBuilder, rpc } from "@stellar/stellar-sdk"; // the repository root's copy
import { errorsFromEvents } from "../../packages/client/src/tx.ts";

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const panel = read("../src/panel-run.json"), page = read("../src/proof-page.json");
const latest = read("../../docs/proof/latest.json"), x402 = read("../../docs/proof/x402-2026-12-21.json");
const voice = read("../src/voice.json"), script = read("../src/script.json");
let bad = 0;
const check = (name, ok, detail = "") => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`); };
const horizon = async (h) => (await fetch(`https://horizon-testnet.stellar.org/transactions/${h}`)).json();

await Promise.all(panel.tx.map(async (t) => { const r = await horizon(t.hash); check(`panel ${t.step} ${t.hash.slice(0, 10)}`, r.successful === t.ok, `successful=${r.successful}, ledger ${r.ledger}`); }));

const rob = read("../src/rob-run.json"), server = new rpc.Server("https://soroban-testnet.stellar.org");
const [fill, theft] = await Promise.all(["Put 1,000 test XLM inside", "rob"].map(async (step) => {
  const { envelope_xdr } = await horizon(rob.tx.find((t) => t.step === step).hash);
  const tx = TransactionBuilder.fromXDR(envelope_xdr, Networks.TESTNET);
  const call = JSON.parse(JSON.stringify((tx.innerTransaction ?? tx).operations[0].func, (_, v) => (typeof v === "bigint" ? String(v) : v))).invoke_contract;
  return { token: call.contract_address, fn: call.function_name, from: call.args[0].address, to: call.args[1].address, stroops: call.args[2].i128 };
}));
await Promise.all(rob.tx.map(async (t) => { const r = await horizon(t.hash); check(`robbery: ${t.step} ${t.hash.slice(0, 10)}`, r.successful === t.ok, `successful=${r.successful}, ledger ${r.ledger}`); }));
const native = Asset.native().contractId(Networks.TESTNET), XLM_1000 = "10000000000";
check("robbery: 1,000 XLM went into the vault", fill.fn === "transfer" && fill.token === native && fill.stroops === XLM_1000, fill.to);
check("robbery: the refused transaction asked for 1,000 XLM from that vault to the address on screen", theft.fn === "transfer" && theft.token === native && theft.from === fill.to && theft.to === rob.to && theft.stroops === XLM_1000 && rob.amount === "1000", theft.to);
const sac = await server.getSACBalance(fill.to, Asset.native(), Networks.TESTNET);
check("robbery: the vault still holds 1,000 XLM", sac.balanceEntry?.amount === XLM_1000 && rob.result.before === "1,000 XLM" && rob.result.after === "1,000 XLM", `${sac.balanceEntry?.amount} stroops`);
const got = await server.getTransaction(rob.tx.at(-1).hash);
if (got.status === "NOT_FOUND") console.log("--   robbery: error code not checked, the RPC no longer has the transaction");
else { const [e] = errorsFromEvents(got.diagnosticEventsXdr).contractErrors; check("robbery: refused with error 15 by a policy of the vault", e?.code === 15 && rob.result.detail.includes("Error 15, RecipientNotAllowed"), JSON.stringify(e)); }
check("robbery: the page says", rob.result.text === "Refused. This address is not on the list. The money is still in the vault.");
const has = (step, text) => check(`panel ${step} shows`, panel.tx.find((t) => t.step === step).text.includes(text), text);
check("rule 50 XLM / 10 min, two recipients", panel.rule.limit === "50" && panel.rule.minutes === "10" && panel.rule.recipients.length === 2);
has("pay-a", "budget before: 50 XLM"); has("limit", "budget before: 40 XLM"); has("limit", "3221"); has("unknown", "15 ·"); has("drain", "990 XLM"); has("drain", "15 ·"); has("after", "3000");
const failed = latest.steps.filter((s) => s.actual === "❌").length;
check("26/26 verified", latest.summary.matched === 26 && latest.summary.steps === 26 && latest.steps.every((s) => s.matches));
check("7 attacks rejected", failed === 7 && latest.summary.expectedRejections === 7, `${failed} ❌ steps`);
check("/proof page text", page.resultText.includes("26/26") && page.resultText.includes("7 rejected"));
check("explorer page is step 19, failed", page.step.hash === latest.steps[18].txHash && page.expertText.includes("Status:Failed"));
check("1,000 XLM in the illustration = migration of the reference run", latest.steps.some((s) => s.step.includes("1,000 XLM")));
const [a, b] = x402.scenarios;
check("x402 6 XLM, 402 → 200", a.offer.amountXlm === "6" && a.httpStatus.withoutPayment === 402 && a.httpStatus.withPayment === 200, a.settlementTx.slice(0, 8));
check("x402 402 → 402, code 3221, nothing sent", b.httpStatus.withPayment === 402 && b.simulation.errorCodes[0] === 3221 && b.settlementTx === null);
const settled = await horizon(a.settlementTx);
check("x402 settlement on Horizon", settled.successful === true);
check("x402 budget 10 XLM, 1 XLM spent before", x402.agentRule.limitXlm === "10" && x402.steps[7].step.includes("1 XLM"));
check("captions = the owner's script", script.every((l) => voice.find((v) => v.id === l.id)?.words.map((w) => w.w).join(" ") === l.text));
console.log(bad ? `${bad} FAILED` : "all figures match");
process.exit(bad ? 1 : 0);
