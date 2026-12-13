import i18n from "i18next";
import { useEffect } from "react";
import { initReactI18next, useTranslation } from "react-i18next";
import en from "../i18n/locales/en/plugin.json" with { type: "json" };
import ru from "../i18n/locales/ru/plugin.json" with { type: "json" };
import { readHostLocale, useHostLocale } from "./host-language";

// Own instance. The client bundle includes this copy, so it does not call
// Sharkord's i18next or change the host language.
void i18n.use(initReactI18next).init({
  resources: {
    en: { plugin: en },
    ru: { plugin: ru },
  },
  lng: readHostLocale(),
  fallbackLng: "en",
  supportedLngs: ["en", "ru"],
  nonExplicitSupportedLngs: true,
  defaultNS: "plugin",
  ns: ["plugin"],
  interpolation: { escapeValue: false },
  returnNull: false,
});

const usePluginT = () => {
  const locale = useHostLocale();
  const { t, i18n: instance } = useTranslation("plugin");

  useEffect(() => {
    if (instance.resolvedLanguage !== locale) {
      void instance.changeLanguage(locale);
    }
  }, [instance, locale]);

  return t;
};

export { i18n, usePluginT };
