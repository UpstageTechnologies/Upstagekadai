/**
 * Cross-platform SHA-256 password hashing & verification compatible with Kadai-webApp.
 * Produces identical "kadai_v1$<sha256>" hashes on Android, iOS, and Web.
 */

const SALT_PREFIX = "kadai_salt_v1_";

function simpleSha256(ascii) {
  function rightRotate(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }

  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let lengthProperty = "length";
  let i, j;
  let result = "";

  const words = [];
  const asciiBitLength = ascii[lengthProperty] * 8;

  let hash = [];
  const k = [];
  let primeCounter = 0;

  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (i = 0; i < 300; i += candidate) {
        isComposite[i] = candidate;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  hash = hash.slice(0, 8);

  ascii += "\x80";
  while ((ascii[lengthProperty] % 64) - 56) ascii += "\x00";
  for (i = 0; i < ascii[lengthProperty]; i++) {
    j = ascii.charCodeAt(i);
    if (j >> 8) return "";
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words[lengthProperty]] = (asciiBitLength / maxWord) | 0;
  words[words[lengthProperty]] = asciiBitLength;

  for (j = 0; j < words[lengthProperty]; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash;
    hash = hash.slice(0, 8);

    for (i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];

      const s0 = rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3);
      const s1 = rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10);
      w[i] = i < 16 ? w[i] : (w[i - 16] + s0 + w[i - 7] + s1) | 0;

      const s1_maj = rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25);
      const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
      const temp1 = (hash[7] + s1_maj + ch + k[i] + w[i]) | 0;
      const s0_maj = rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22);
      const maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
      const temp2 = (s0_maj + maj) | 0;

      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
    }

    for (i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (i = 0; i < 8; i++) {
    for (j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? "0" : "") + b.toString(16);
    }
  }
  return result;
}

export function hashPasswordSync(password) {
  if (!password) return "";
  const trimmed = String(password).trim();
  const hash = simpleSha256(SALT_PREFIX + trimmed);
  return `kadai_v1$${hash}`;
}

export async function hashPassword(password) {
  return hashPasswordSync(password);
}

export function verifyPasswordSync(enteredPassword, storedHash, legacyPlaintext) {
  if (!enteredPassword) return false;
  const trimmedEntered = String(enteredPassword).trim();

  if (storedHash) {
    if (storedHash.startsWith("kadai_v1$")) {
      if (hashPasswordSync(trimmedEntered) === storedHash) return true;
    }
    const rawHash = simpleSha256(trimmedEntered);
    if (rawHash.toLowerCase() === String(storedHash).toLowerCase()) return true;
    const saltedRaw = simpleSha256(SALT_PREFIX + trimmedEntered);
    if (saltedRaw.toLowerCase() === String(storedHash).toLowerCase()) return true;
  }

  if (legacyPlaintext !== undefined && legacyPlaintext !== null && String(legacyPlaintext).trim() !== "") {
    return String(legacyPlaintext).trim() === trimmedEntered;
  }

  return false;
}

export async function verifyPassword(enteredPassword, storedHash, legacyPlaintext) {
  return verifyPasswordSync(enteredPassword, storedHash, legacyPlaintext);
}
