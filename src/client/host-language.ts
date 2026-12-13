import { useSyncExternalStore } from "react";
import { normalizeLocale, type SupportedLocale } from "../i18n/text";

// Sharkord persists the selected language here. The plugin SDK's invoker.locale
// is captured when the session starts and does not move if the user switches
// language later. This module only reads the key.
const HOST_LANGUAGE_KEY = "sharkord-language";

const readHostLanguage = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(HOST_LANGUAGE_KEY) ?? null;
  } catch {
    return null;
  }
};

const readHostLocale = (): SupportedLocale => normalizeLocale(readHostLanguage());

const subscribeHostLocale = (onChange: () => void): (() => void) => {
  const notify = (event?: Event) => {
    if (event instanceof StorageEvent && event.key !== HOST_LANGUAGE_KEY) return;

    onChange();
  };

  // `storage` fires in other documents. A click in this document runs after
  // Sharkord's settings handler writes the key, so an open panel follows the
  // change without polling or patching Storage.
  window.addEventListener("storage", notify);
  window.addEventListener("click", notify);

  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener("click", notify);
  };
};

const useHostLocale = (): SupportedLocale =>
  useSyncExternalStore(subscribeHostLocale, readHostLocale, () => "en");

export { HOST_LANGUAGE_KEY, readHostLocale, useHostLocale };
