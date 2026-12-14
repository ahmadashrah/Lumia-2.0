import { describe, it, expect, beforeAll } from "vitest";
import { db } from "@/lib/db";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { setSwitch, isModuleEnabled, checkAutomationGate, assertModuleEnabled, assertIntegrationEnabled } from "@/modules/platform/switches/service";
import { SWITCHES } from "@/modules/platform/switches/catalog";
import { allocateCompanyReference, mapModuleRecord, formatReference } from "@/modules/platform/registry/service";
import { detectFileType } from "@/modules/platform/files/validation";
import { storeFile, readFileBytes } from "@/modules/platform/files/service";
import { ceo, makeUser, resetSwitches } from "./helpers";

describe("secret encryption", () => {
  it("round-trips and detects tampering", () => {
    const enc = encryptSecret("api-key-123");
    expect(enc).not.toContain("api-key-123");
    expect(decryptSecret(enc)).toBe("api-key-123");
    const parts = enc.split(".");
    parts[3] = Buffer.from("garbage").toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });
});

describe("switches", () => {
  beforeAll(resetSwitches);

  it("all automations and AI are OFF by default; modules ON", () => {
    for (const s of SWITCHES) {
      if (s.category === "AUTOMATION" || s.category === "AI") expect(s.defaultEnabled).toBe(false);
      if (s.category === "MODULE") expect(s.defaultEnabled).toBe(true);
    }
  });

  it("disabling one module does not disable others; only CEO may switch", async () => {
    const { actor } = await ceo();
    const { actor: exec } = await makeUser("EXECUTIVE");
    await expect(setSwitch(exec, "module.crm", false, "x")).rejects.toThrow(/Only the CEO/);
    await expect(setSwitch(actor, "module.crm", false, "")).rejects.toThrow(/reason/);
    await setSwitch(actor, "module.crm", false, "maintenance");
    expect(await isModuleEnabled("crm")).toBe(false);
    expect(await isModuleEnabled("ops")).toBe(true);
    expect(await isModuleEnabled("finance")).toBe(true);
    await expect(assertModuleEnabled("crm")).rejects.toThrow(/switched off/);
    await expect(assertIntegrationEnabled("integration.b_c.client_lookup")).rejects.toThrow(/switched off/);
    await setSwitch(actor, "module.crm", true, "maintenance done");
    await assertIntegrationEnabled("integration.b_c.client_lookup");
  });

  it("automation gate honours its switch, required modules and global emergency shutdown", async () => {
    const { actor } = await ceo();
    expect((await checkAutomationGate("automation.tender.deadline_reminders")).allowed).toBe(false);
    await setSwitch(actor, "automation.tender.deadline_reminders", true, "go live");
    expect((await checkAutomationGate("automation.tender.deadline_reminders")).allowed).toBe(true);
    await setSwitch(actor, "global.automation_shutdown", true, "emergency");
    const g = await checkAutomationGate("automation.tender.deadline_reminders");
    expect(g.allowed).toBe(false);
    expect(g.reason).toMatch(/emergency/i);
    await setSwitch(actor, "global.automation_shutdown", false, "resolved");
    await setSwitch(actor, "module.tender", false, "maint");
    expect((await checkAutomationGate("automation.tender.deadline_reminders")).allowed).toBe(false);
    await setSwitch(actor, "module.tender", true, "maint done");
    await setSwitch(actor, "automation.tender.deadline_reminders", false, "reset");
  });
});

describe("company project reference registry", () => {
  it("formats references", () => {
    expect(formatReference(2026, 1)).toBe("AP-2026-0001");
    expect(formatReference(2026, 12345)).toBe("AP-2026-12345");
  });

  it("allocates unique sequential references under concurrency and keeps them immutable", async () => {
    const { actor } = await ceo();
    const year = 3000 + Math.floor(Math.random() * 5000);
    const refs = await Promise.all(Array.from({ length: 8 }, (_, i) => db.$transaction((tx) => allocateCompanyReference(tx, actor, `Concurrent ${i}`, year))));
    const seqs = refs.map((r) => r.sequence).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    await expect(db.companyProject.update({ where: { id: refs[0].id }, data: { reference: "AP-0000-9999" } })).rejects.toThrow();
    await expect(db.companyProject.delete({ where: { id: refs[0].id } })).rejects.toThrow();
    // title is not part of the reference and may be corrected
    await db.companyProject.update({ where: { id: refs[0].id }, data: { title: "Corrected title" } });
  });

  it("maps independent module identifiers and refuses conflicting remaps", async () => {
    const { actor } = await ceo();
    const cp = await db.$transaction((tx) => allocateCompanyReference(tx, actor, "Mapping test", 2032 + Math.floor(Math.random() * 900)));
    const r1 = `ops-${cp.id}`;
    await db.$transaction((tx) => mapModuleRecord(tx, actor, cp.id, "ops", "Project", r1));
    await db.$transaction((tx) => mapModuleRecord(tx, actor, cp.id, "ops", "Project", r1)); // idempotent
    await expect(db.$transaction((tx) => mapModuleRecord(tx, actor, cp.id, "ops", "Project", `${r1}-b`))).rejects.toThrow(/already mapped/);
    const cp2 = await db.$transaction((tx) => allocateCompanyReference(tx, actor, "Mapping test 2", cp.year));
    await expect(db.$transaction((tx) => mapModuleRecord(tx, actor, cp2.id, "ops", "Project", r1))).rejects.toThrow(/another company project/);
  });
});

describe("file validation & private storage", () => {
  const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);

  it("detects allowed types by content, not name", () => {
    expect(detectFileType(pdf, "drawing.pdf")?.mime).toBe("application/pdf");
    expect(detectFileType(png, "photo.jpg")?.mime).toBe("image/png");
    expect(detectFileType(exe, "invoice.pdf")).toBeNull();
    expect(detectFileType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2]), "archive.zip")).toBeNull();
  });

  it("stores files privately and reads them back; rejects disallowed files", async () => {
    const { actor } = await makeUser("MANAGER");
    const f = await storeFile(actor, { bytes: pdf, filename: "../../etc/passwd spec.pdf", ownerModule: "ops" });
    expect(f.originalName).not.toContain("/");
    expect(f.scanStatus).toBe("UNSCANNED");
    const { bytes } = await readFileBytes(f.id);
    expect(bytes.equals(pdf)).toBe(true);
    await expect(storeFile(actor, { bytes: exe, filename: "x.pdf", ownerModule: "ops" })).rejects.toThrow(/not an allowed file type/);
    await expect(storeFile(actor, { bytes: pdf, filename: "x.pdf", ownerModule: "ops", imagesOnly: true })).rejects.toThrow(/Only photos/);
  });

  it("refuses to serve quarantined files", async () => {
    const { actor } = await makeUser("MANAGER");
    const f = await storeFile(actor, { bytes: pdf, filename: "q.pdf", ownerModule: "ops" });
    await db.storedFile.update({ where: { id: f.id }, data: { scanStatus: "INFECTED" } });
    await expect(readFileBytes(f.id)).rejects.toThrow(/quarantined/);
  });
});
