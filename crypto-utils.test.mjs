import assert from "node:assert/strict";
import test from "node:test";
import { decryptInquiry, encryptInquiry, generateIdentity } from "./crypto-utils.mjs";

test("verschlüsselte Anfrage lässt sich nur mit dem passenden Schlüssel und Kontext öffnen", async () => {
  const sender = await generateIdentity();
  const recipient = await generateIdentity();
  const context = "produkt-1:mitglied-1:anbieter-1";
  const message = "Bitte melden Sie sich bei mir – Grüße 👋.";
  const envelope = await encryptInquiry(message, sender, recipient.encryptionPublicKey, context);

  assert.equal(await decryptInquiry(envelope, recipient, context), message);
  await assert.rejects(decryptInquiry(envelope, sender, context));
  await assert.rejects(decryptInquiry(envelope, recipient, "produkt-2:mitglied-1:anbieter-1"));
});

test("veränderte Chiffretexte werden durch die Signaturprüfung erkannt", async () => {
  const sender = await generateIdentity();
  const recipient = await generateIdentity();
  const envelope = await encryptInquiry("Vertrauliche Anfrage", sender, recipient.encryptionPublicKey, "p:u:r");
  envelope.message_ciphertext = `${envelope.message_ciphertext.slice(0, -4)}AAAA`;

  await assert.rejects(decryptInquiry(envelope, recipient, "p:u:r"), /Signatur/);
});
