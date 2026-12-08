// Before the rename to OruAI this browser kept its settings (sign-in key,
// theme, pins and so on) under `gai.` keys. Copy them to `oruai.` once, so
// nobody is signed out or loses their choices.

try {
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith('gai.')) continue;
    const renamed = `oruai.${key.slice(4)}`;
    const value = localStorage.getItem(key);
    if (localStorage.getItem(renamed) === null && value !== null) localStorage.setItem(renamed, value);
  }
} catch {
  /* storage unavailable: nothing to carry over */
}

export {};
