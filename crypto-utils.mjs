const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function concatBytes(...arrays) {
  const output = new Uint8Array(arrays.reduce((length, array) => length + array.length, 0));
  let offset = 0;
  for (const array of arrays) {
    output.set(array, offset);
    offset += array.length;
  }
  return output;
}

async function importEcdhPublicKey(encoded) {
  return crypto.subtle.importKey("raw", decodeBase64(encoded), { name: "ECDH", namedCurve: "P-256" }, false, []);
}

async function importSigningPublicKey(encoded) {
  return crypto.subtle.importKey("raw", decodeBase64(encoded), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}

async function deriveMessageKey(privateKey, publicKey, salt, context) {
  const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: textEncoder.encode(`nahgut-inquiry-v1:${context}`) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function signatureInput(context, salt, nonce, ciphertext) {
  return concatBytes(textEncoder.encode(`nahgut-inquiry-v1:${context}\0`), salt, nonce, ciphertext);
}

export async function generateIdentity() {
  const [encryption, signing] = await Promise.all([
    crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]),
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]),
  ]);
  const [encryptionPublicKey, signingPublicKey] = await Promise.all([
    crypto.subtle.exportKey("raw", encryption.publicKey),
    crypto.subtle.exportKey("raw", signing.publicKey),
  ]);
  const publicKeys = {
    encryptionPublicKey: encodeBase64(new Uint8Array(encryptionPublicKey)),
    signingPublicKey: encodeBase64(new Uint8Array(signingPublicKey)),
  };
  return {
    encryptionPrivateKey: encryption.privateKey,
    signingPrivateKey: signing.privateKey,
    ...publicKeys,
    fingerprint: await fingerprintPublicKeys(publicKeys),
  };
}

export async function fingerprintPublicKeys({ encryptionPublicKey, signingPublicKey }) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    textEncoder.encode(`nahgut-key-fingerprint-v1:${encryptionPublicKey}:${signingPublicKey}`),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join("");
}

export async function encryptInquiry(plaintext, senderIdentity, recipientEncryptionPublicKey, context) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const recipientKey = await importEcdhPublicKey(recipientEncryptionPublicKey);
  const messageKey = await deriveMessageKey(senderIdentity.encryptionPrivateKey, recipientKey, salt, context);
  const contextBytes = textEncoder.encode(`nahgut-inquiry-v1:${context}`);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: contextBytes, tagLength: 128 },
    messageKey,
    textEncoder.encode(plaintext),
  ));
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    senderIdentity.signingPrivateKey,
    signatureInput(context, salt, nonce, ciphertext),
  ));
  return {
    message_ciphertext: encodeBase64(ciphertext),
    message_salt: encodeBase64(salt),
    message_nonce: encodeBase64(nonce),
    message_signature: encodeBase64(signature),
    sender_encryption_public_key: senderIdentity.encryptionPublicKey,
    sender_signing_public_key: senderIdentity.signingPublicKey,
  };
}

export async function decryptInquiry(envelope, recipientIdentity, context) {
  const salt = decodeBase64(envelope.message_salt);
  const nonce = decodeBase64(envelope.message_nonce);
  const ciphertext = decodeBase64(envelope.message_ciphertext);
  const senderEncryptionKey = await importEcdhPublicKey(envelope.sender_encryption_public_key);
  const senderSigningKey = await importSigningPublicKey(envelope.sender_signing_public_key);
  const signatureValid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    senderSigningKey,
    decodeBase64(envelope.message_signature),
    signatureInput(context, salt, nonce, ciphertext),
  );
  if (!signatureValid) throw new Error("Die Signatur der Nachricht ist ungültig.");

  const messageKey = await deriveMessageKey(recipientIdentity.encryptionPrivateKey, senderEncryptionKey, salt, context);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: nonce, additionalData: textEncoder.encode(`nahgut-inquiry-v1:${context}`), tagLength: 128 },
    messageKey,
    ciphertext,
  );
  return textDecoder.decode(plaintext);
}
