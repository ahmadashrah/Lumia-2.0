import nodemailer from "nodemailer";

/**
 * Provider adapters. Outcomes:
 *  SENT       — the provider accepted the message.
 *  REJECTED   — definitely not accepted (connection refused, authentication, validation). `retryable` says whether a later attempt may succeed.
 *  UNCERTAIN  — the request may have reached the provider (timeout / dropped connection after sending). Never retried automatically.
 */
export type SendOutcome = { outcome: "SENT"; providerMessageId: string } | { outcome: "REJECTED"; error: string; retryable: boolean } | { outcome: "UNCERTAIN"; error: string };
export interface OutAttachment { filename: string; content: Buffer; contentType: string }
export interface OutMessage { channel: "EMAIL" | "SMS"; to: string; subject?: string | null; body: string; idempotencyKey: string; attachments?: OutAttachment[] }
export interface ProviderConfig { kind: string; config: Record<string, unknown>; secret: string | null }

export const PROVIDER_KINDS = {
  SANDBOX_EMAIL: { channel: "EMAIL", label: "Sandbox email (records only, never sends)", fields: ["simulate"], secret: null },
  SANDBOX_SMS: { channel: "SMS", label: "Sandbox SMS (records only, never sends)", fields: ["simulate"], secret: null },
  SMTP: { channel: "EMAIL", label: "SMTP server", fields: ["host", "port", "secure", "username", "fromAddress"], secret: "Password" },
  ZOHO_MAIL: { channel: "EMAIL", label: "Zoho Mail (SMTP)", fields: ["host", "port", "username", "fromAddress"], secret: "App password" },
  TWILIO: { channel: "SMS", label: "Twilio SMS", fields: ["accountSid", "fromNumber"], secret: "Auth token" },
  /** AI providers are usable ONLY by the OPS client-report writer (see ./ai.ts) and only while its switch is ON. */
  SANDBOX_AI: { channel: "AI", label: "Sandbox AI (no AI; copies the text for review)", fields: ["simulate"], secret: null },
  ANTHROPIC: { channel: "AI", label: "Anthropic Claude (client report writer only)", fields: ["model"], secret: "API key" },
} as const;
export type ProviderChannel = "EMAIL" | "SMS" | "AI";
export type ProviderKind = keyof typeof PROVIDER_KINDS;

export const forcedSandbox = () => process.env.LUMIA_FORCE_SANDBOX_PROVIDERS === "true" || process.env.NODE_ENV === "test";

const SMTP_DEFINITELY_NOT_SENT = new Set(["ECONNECTION", "EAUTH", "EDNS", "ECONNREFUSED", "ENOTFOUND", "EENVELOPE", "EMESSAGE", "ETLS", "EREQUIRETLS"]);

function sandbox(cfg: ProviderConfig, m: OutMessage): SendOutcome {
  const sim = String(cfg.config.simulate ?? "SENT");
  if (sim === "REJECTED") return { outcome: "REJECTED", error: "Sandbox: simulated rejection", retryable: true };
  if (sim === "UNCERTAIN") return { outcome: "UNCERTAIN", error: "Sandbox: simulated timeout after the request was sent" };
  return { outcome: "SENT", providerMessageId: `sandbox-${m.idempotencyKey}` };
}

async function smtp(cfg: ProviderConfig, m: OutMessage): Promise<SendOutcome> {
  const c = cfg.config;
  const host = String(c.host ?? (cfg.kind === "ZOHO_MAIL" ? "smtp.zoho.com" : ""));
  const port = Number(c.port ?? (cfg.kind === "ZOHO_MAIL" ? 465 : 587));
  const transporter = nodemailer.createTransport({
    host, port, secure: cfg.kind === "ZOHO_MAIL" ? port === 465 : Boolean(c.secure),
    auth: c.username ? { user: String(c.username), pass: cfg.secret ?? "" } : undefined,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
  try {
    const info = await transporter.sendMail({ from: String(c.fromAddress), to: m.to, subject: m.subject ?? "", text: m.body, attachments: m.attachments?.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })), messageId: `<${m.idempotencyKey.replace(/[^a-zA-Z0-9.-]/g, "-")}@lumia>` });
    return { outcome: "SENT", providerMessageId: info.messageId };
  } catch (e) {
    const err = e as { code?: string; responseCode?: number; command?: string; message?: string };
    const msg = `${err.code ?? "ERROR"}${err.responseCode ? ` ${err.responseCode}` : ""}: ${String(err.message ?? "").slice(0, 300)}`;
    if (err.responseCode && err.responseCode >= 500) return { outcome: "REJECTED", error: msg, retryable: false };
    if (err.responseCode && err.responseCode >= 400) return { outcome: "REJECTED", error: msg, retryable: true };
    if ((err.code && SMTP_DEFINITELY_NOT_SENT.has(err.code)) || err.command === "CONN" || err.command === "AUTH") return { outcome: "REJECTED", error: msg, retryable: true };
    return { outcome: "UNCERTAIN", error: msg };
  } finally {
    transporter.close();
  }
}

async function twilio(cfg: ProviderConfig, m: OutMessage): Promise<SendOutcome> {
  const sid = String(cfg.config.accountSid ?? "");
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${cfg.secret ?? ""}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ To: m.to, From: String(cfg.config.fromNumber ?? ""), Body: m.body }),
      signal: ctl.signal,
    });
    const json = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
    if (res.ok && json.sid) return { outcome: "SENT", providerMessageId: json.sid };
    if (res.status >= 400 && res.status < 500) return { outcome: "REJECTED", error: `HTTP ${res.status}: ${json.message ?? ""}`.slice(0, 300), retryable: res.status === 429 };
    return { outcome: "UNCERTAIN", error: `HTTP ${res.status}: provider error after the request was received` };
  } catch (e) {
    const cause = (e as { cause?: { code?: string } }).cause?.code;
    if (cause && ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "CERT_HAS_EXPIRED"].includes(cause)) return { outcome: "REJECTED", error: `Connection failed (${cause})`, retryable: true };
    return { outcome: "UNCERTAIN", error: ctl.signal.aborted ? "Timed out waiting for Twilio" : `Network error: ${(e as Error).message}`.slice(0, 300) };
  } finally {
    clearTimeout(t);
  }
}

export async function sendVia(cfg: ProviderConfig, m: OutMessage): Promise<SendOutcome & { effectiveKind: string }> {
  if (cfg.kind.startsWith("SANDBOX_")) return { ...sandbox(cfg, m), effectiveKind: cfg.kind };
  if (forcedSandbox()) return { ...sandbox({ ...cfg, config: {} }, m), effectiveKind: `${cfg.kind} (forced sandbox)` };
  if (cfg.kind === "SMTP" || cfg.kind === "ZOHO_MAIL") return { ...(await smtp(cfg, m)), effectiveKind: cfg.kind };
  if (cfg.kind === "TWILIO") return { ...(await twilio(cfg, m)), effectiveKind: cfg.kind };
  return { outcome: "REJECTED", error: `Unknown provider kind ${cfg.kind}`, retryable: false, effectiveKind: cfg.kind };
}

/** Connectivity check without sending anything. */
export async function checkProvider(cfg: ProviderConfig): Promise<{ ok: boolean; message: string }> {
  if (cfg.kind.startsWith("SANDBOX_")) return { ok: true, message: "Sandbox provider: nothing is sent." };
  if (cfg.kind === "ANTHROPIC") {
    if (forcedSandbox()) return { ok: true, message: "Sandbox is forced in this environment; Anthropic was not contacted." };
    const { checkAnthropic } = await import("./ai");
    return checkAnthropic(cfg);
  }
  if (forcedSandbox()) return { ok: true, message: "Sandbox is forced in this environment (LUMIA_FORCE_SANDBOX_PROVIDERS); the provider was not contacted." };
  if (cfg.kind === "SMTP" || cfg.kind === "ZOHO_MAIL") {
    const c = cfg.config;
    const port = Number(c.port ?? (cfg.kind === "ZOHO_MAIL" ? 465 : 587));
    const tr = nodemailer.createTransport({ host: String(c.host ?? "smtp.zoho.com"), port, secure: cfg.kind === "ZOHO_MAIL" ? port === 465 : Boolean(c.secure), auth: c.username ? { user: String(c.username), pass: cfg.secret ?? "" } : undefined, connectionTimeout: 10_000 });
    try {
      await tr.verify();
      return { ok: true, message: "Connected and authenticated." };
    } catch (e) {
      return { ok: false, message: String((e as Error).message).slice(0, 300) };
    } finally {
      tr.close();
    }
  }
  if (cfg.kind === "TWILIO") {
    const sid = String(cfg.config.accountSid ?? "");
    try {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}.json`, { headers: { Authorization: `Basic ${Buffer.from(`${sid}:${cfg.secret ?? ""}`).toString("base64")}` }, signal: AbortSignal.timeout(10_000) });
      return res.ok ? { ok: true, message: "Account reachable and credentials accepted." } : { ok: false, message: `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, message: String((e as Error).message).slice(0, 300) };
    }
  }
  return { ok: false, message: "Unknown provider kind." };
}
