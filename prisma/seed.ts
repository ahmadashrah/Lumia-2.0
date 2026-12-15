/**
 * Seeds only structural configuration (switch catalog) and the initial CEO account.
 * It never creates business data. CEO credentials come from the environment:
 *   LUMIA_CEO_EMAIL, LUMIA_CEO_NAME, LUMIA_CEO_PASSWORD
 * Docker quick trial only: when LUMIA_CEO_BOOTSTRAP_FILE is set and no password is given, a random
 * one-time password is generated, written to that file (mode 600, never printed) and must be changed
 * at first sign-in.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { hash } from "@node-rs/argon2";
import { SWITCHES } from "../src/modules/platform/switches/catalog";

const db = new PrismaClient();

async function main() {
  for (const def of SWITCHES) {
    await db.systemSwitch.upsert({
      where: { key: def.key },
      create: { key: def.key, category: def.category, label: def.label, description: def.description, enabled: def.defaultEnabled },
      update: { label: def.label, description: def.description, category: def.category },
    });
  }
  console.log(`Switch catalog synchronized (${SWITCHES.length} switches; existing ON/OFF states preserved).`);

  const ceo = await db.user.findFirst({ where: { role: "CEO" } });
  if (ceo) {
    console.log(`CEO account exists (${ceo.email}).`);
    return;
  }
  const email = process.env.LUMIA_CEO_EMAIL?.trim().toLowerCase();
  const name = process.env.LUMIA_CEO_NAME?.trim();
  let password = process.env.LUMIA_CEO_PASSWORD;
  const bootstrapFile = process.env.LUMIA_CEO_BOOTSTRAP_FILE;
  const generated = !password && Boolean(bootstrapFile);
  if (generated) password = randomBytes(12).toString("base64url");
  if (!email || !name || !password) {
    console.log("No CEO account yet. Set LUMIA_CEO_EMAIL, LUMIA_CEO_NAME and LUMIA_CEO_PASSWORD and re-run `npm run db:seed`.");
    return;
  }
  if (password.length < 12) throw new Error("LUMIA_CEO_PASSWORD must be at least 12 characters.");
  const passwordHash = await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
  await db.user.create({ data: { email, name, role: "CEO", passwordHash, mustChangePassword: generated } });
  if (generated && bootstrapFile) {
    writeFileSync(bootstrapFile, `Email: ${email}\nOne-time password: ${password}\nYou must change it at first sign-in.\n`, { mode: 0o600 });
    console.log(`CEO account created for ${email}. The one-time password is in ${bootstrapFile}.`);
    return;
  }
  console.log(`CEO account created for ${email}. MFA enrollment is required at first sign-in. Remove LUMIA_CEO_PASSWORD from the environment now.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
