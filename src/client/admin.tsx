import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Group, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SettingsSection, Switch } from "@sharkord/ui";
import type { DiagnosticStepId, MusicSourceId, PublicConfig, PublicProvider } from "../contract";
import { parseUserText } from "../i18n/text";
import { usePluginT } from "./i18n";
import { callAction } from "./store";

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : "";

const AdminFrame = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
    <h2 className="text-lg font-semibold">{title}</h2>
    {children}
  </div>
);

const Field = ({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) => (
  <Group label={label} description={hint} required={required}>
    {children}
  </Group>
);

const CheckField = ({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <label htmlFor={id} className="flex items-start gap-2 text-sm">
    <input id={id} className="mt-0.5" type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    <span className="flex flex-col gap-0.5">
      <span>{label}</span>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </span>
  </label>
);

const Block = ({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) => (
  <div className="flex flex-col gap-3 border-t border-border pt-4">
    <div className="flex flex-col gap-1">
      <h4 className="text-sm font-semibold">{title}</h4>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
    </div>
    {children}
  </div>
);

const useAdminConfig = () => {
  const t = usePluginT();
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [error, setError] = useState("");

  const reload = () => {
    callAction("getAdminConfig")
      .then((next) => {
        setConfig(next);
        setError("");
      })
      .catch((reason: unknown) => {
        const parsed = parseUserText(messageOf(reason));

        setError(parsed ? t(parsed.key, parsed.params ?? {}) : t("error.generic"));
      });
  };

  useEffect(() => {
    reload();
  }, []);

  const run = async (work: () => Promise<{ config: PublicConfig }>) => {
    try {
      const result = await work();

      setConfig(result.config);
      setError("");
    } catch (reason) {
      const parsed = parseUserText(messageOf(reason));

      setError(parsed ? t(parsed.key, parsed.params ?? {}) : t("error.generic"));
    }
  };

  return { config, error, run, t };
};

const TestControl = ({
  onTest,
  before,
  children,
}: {
  onTest: () => Promise<{ message: { key: string; params?: Record<string, string | number> } }>;
  before?: ReactNode;
  children: ReactNode;
}) => {
  const t = usePluginT();
  const [result, setResult] = useState("");

  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <div className="flex flex-wrap items-start gap-2">
        {before}
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            onTest().then(
              (value) => setResult(t(value.message.key, value.message.params ?? {})),
              () => setResult(t("admin.testFailed")),
            )
          }
        >
          {t("admin.test")}
        </Button>
        {children}
      </div>
      {result ? (
        <p role="status" className="w-full break-words text-sm">
          {result}
        </p>
      ) : null}
    </div>
  );
};

const proxyChoices = (config: PublicConfig, allowInherit: boolean, transport: "js" | "any" = "js") => [
  ...(allowInherit ? [{ id: "inherit", label: "admin.inherit" }] : []),
  { id: "direct", label: "admin.direct" },
  ...config.proxies
    .filter((proxy) => transport === "any" || proxy.protocol === "http" || proxy.protocol === "https")
    .map((proxy) => ({ id: proxy.id, label: proxy.name })),
];

const artworkProxyChoices = (config: PublicConfig, allowInherit: boolean) => [
  ...(allowInherit ? [{ id: "inherit", label: "admin.inherit" }] : []),
  { id: "disabled", label: "admin.artworkDisabled" },
  ...proxyChoices(config, false),
];

const effectiveLabel = (
  effective: PublicConfig["globalEffective"],
  t: ReturnType<typeof usePluginT>,
): string => (effective.kind === "direct" ? t("admin.direct") : effective.name);

const choiceText = (
  choice: { id: string; label: string },
  t: ReturnType<typeof usePluginT>,
): string => {
  if (choice.id === "inherit") return t("admin.inherit");
  if (choice.id === "disabled") return t("admin.artworkDisabled");
  if (choice.id === "direct") return t("admin.direct");

  return choice.label;
};

const ChoiceSelect = ({
  id,
  label,
  value,
  placeholder,
  options,
  onChange,
}: {
  id?: string;
  label: string;
  value: string;
  placeholder?: string;
  options: { id: string; label: string }[];
  onChange: (value: string) => void;
}) => (
  <Select value={value || undefined} onValueChange={onChange}>
    <SelectTrigger id={id} aria-label={label} className="w-full">
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
    <SelectContent>
      {options.map((option) => (
        <SelectItem key={option.id} value={option.id}>
          {option.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

const GeneralTab = () => {
  const { config, error, run, t } = useAdminConfig();
  const [bitrate, setBitrate] = useState("128k");
  const [introEnabled, setIntroEnabled] = useState(true);
  const [globalProxy, setGlobalProxy] = useState("direct");
  const [globalArtworkProxy, setGlobalArtworkProxy] = useState("disabled");
  const [ytDlpCookies, setYtDlpCookies] = useState("");
  const [clearYtDlpCookies, setClearYtDlpCookies] = useState(false);

  useEffect(() => {
    if (!config) return;

    setBitrate(config.bitrate);
    setIntroEnabled(config.introEnabled);
    setGlobalProxy(config.globalProxy);
    setGlobalArtworkProxy(config.globalArtworkProxy);
  }, [config]);

  if (!config) return <AdminFrame title={t("admin.tabGeneral")}>{error}</AdminFrame>;

  return (
    <AdminFrame title={t("admin.tabGeneral")}>
      <SettingsSection title={t("admin.sectionPlayback")}>
        <Field label={t("admin.generalBitrate")} hint={t("admin.bitrateHint")} required>
          <Input
            id="ym-bitrate"
            aria-label={t("admin.generalBitrate")}
            value={bitrate}
            placeholder="128k"
            onChange={(event) => setBitrate(event.target.value)}
          />
        </Field>
        <Field label={t("admin.introEnabled")} hint={t("admin.introEnabledHint")}>
          <Switch
            id="ym-intro-enabled"
            checked={introEnabled}
            onCheckedChange={setIntroEnabled}
            aria-label={t("admin.introEnabled")}
          />
        </Field>
      </SettingsSection>
      <SettingsSection title={t("admin.sectionGeneralProxy")}>
        <Field label={t("admin.metadataProxy")} hint={t("admin.globalProxyHint")} required>
          <ChoiceSelect
            id="ym-global-proxy"
            label={t("admin.metadataProxy")}
            value={globalProxy}
            options={proxyChoices(config, false).map((choice) => ({ id: choice.id, label: choiceText(choice, t) }))}
            onChange={setGlobalProxy}
          />
        </Field>
        <p className="text-sm text-muted-foreground">{t("admin.effective", { proxy: effectiveLabel(config.globalEffective, t) })}</p>
        <Field label={t("admin.artworkProxy")} hint={t("admin.globalArtworkProxyHint")} required>
          <ChoiceSelect
            id="ym-global-artwork-proxy"
            label={t("admin.artworkProxy")}
            value={globalArtworkProxy}
            options={artworkProxyChoices(config, false).map((choice) => ({ id: choice.id, label: choiceText(choice, t) }))}
            onChange={setGlobalArtworkProxy}
          />
        </Field>
        <p className="text-sm text-muted-foreground">{t("admin.artworkEffective", { route: config.globalArtworkEffective.kind === "disabled" ? t("admin.artworkDisabled") : effectiveLabel(config.globalArtworkEffective, t) })}</p>
      </SettingsSection>
      <SettingsSection title={t("admin.ytDlpCookies")} description={t("admin.ytDlpCookiesHint")}>
        <p className="text-sm text-muted-foreground">{t(config.ytDlpCookiesConfigured ? "admin.secretConfigured" : "admin.secretEmpty")}</p>
        <Field label={t("admin.ytDlpCookies")}>
          <textarea
            className="min-h-28 w-full rounded-md border border-border bg-background p-2 text-sm"
            aria-label={t("admin.ytDlpCookies")}
            value={ytDlpCookies}
            onChange={(event) => setYtDlpCookies(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <CheckField id="ym-clear-ytdlp-cookies" label={t("admin.clearYtDlpCookies")} hint={t("admin.clearYtDlpCookiesHint")} checked={clearYtDlpCookies} onChange={setClearYtDlpCookies} />
      </SettingsSection>
      <Button
        type="button"
        onClick={() => run(async () => {
          const result = await callAction("saveGeneral", { bitrate, introEnabled, globalProxy, globalArtworkProxy, ytDlpCookies, clearYtDlpCookies });
          setYtDlpCookies("");
          setClearYtDlpCookies(false);
          return result;
        })}
      >
        {t("admin.save")}
      </Button>
      {error ? <p role="alert">{error}</p> : null}
    </AdminFrame>
  );
};

const ProxiesTab = () => {
  const { config, error, run, t } = useAdminConfig();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  if (!config) return <AdminFrame title={t("admin.tabProxies")}>{error}</AdminFrame>;

  return (
    <AdminFrame title={t("admin.tabProxies")}>
      {config.proxies.length > 0 ? (
        <SettingsSection title={t("admin.sectionSavedProxies")}>
          <div className="flex flex-col gap-3">
            {config.proxies.map((proxy) => (
              <div key={proxy.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <strong>{proxy.name}</strong>
                <span className="text-sm text-muted-foreground">{proxy.protocol.toUpperCase()}</span>
                <span className="text-sm text-muted-foreground">
                  {proxy.passwordConfigured ? t("admin.secretConfigured") : t("admin.secretEmpty")}
                </span>
                <TestControl onTest={() => callAction("testProxy", { id: proxy.id })}>
                  <Button type="button" variant="destructive" onClick={() => run(() => callAction("deleteProxy", { id: proxy.id }))}>
                    {t("admin.delete")}
                  </Button>
                </TestControl>
              </div>
            ))}
          </div>
        </SettingsSection>
      ) : null}
      <SettingsSection title={t("admin.sectionAddProxy")} description={t("admin.proxyHelp")}>
        <Field label={t("admin.name")} hint={t("admin.proxyNameHint")} required>
          <Input id="ym-proxy-name" aria-label={t("admin.name")} value={name} placeholder="Home" onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label={t("admin.url")} hint={t("admin.proxyUrlHint")} required>
          <Input id="ym-proxy-url" aria-label={t("admin.url")} value={url} placeholder="http://127.0.0.1:8080" onChange={(event) => setUrl(event.target.value)} />
        </Field>
        <Field label={t("admin.username")} hint={t("admin.proxyUserHint")}>
          <Input id="ym-proxy-user" aria-label={t("admin.username")} value={username} placeholder="proxy-user" onChange={(event) => setUsername(event.target.value)} />
        </Field>
        <Field label={t("admin.password")} hint={t("admin.proxyPassHint")}>
          <Input id="ym-proxy-pass" aria-label={t("admin.password")} type="password" value={password} autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} />
        </Field>
        <Button
          type="button"
          onClick={() =>
            run(async () => {
              const result = await callAction("saveProxy", { name, url, username, password });

              setName("");
              setUrl("");
              setUsername("");
              setPassword("");

              return result;
            })
          }
        >
          {t("admin.add")}
        </Button>
      </SettingsSection>
      {error ? <p role="alert">{error}</p> : null}
    </AdminFrame>
  );
};

const emptyHeader = (): { name: string; value: string } => ({ name: "", value: "" });

const StreamerCard = ({
  streamer,
  run,
}: {
  streamer: PublicConfig["streamers"][number];
  run: (work: () => Promise<{ config: PublicConfig }>) => Promise<void>;
}) => {
  const t = usePluginT();
  const [headerName, setHeaderName] = useState("");
  const [headerValue, setHeaderValue] = useState("");
  const kept = streamer.headers.map((header) => ({ name: header.name }));

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <div className="flex flex-col gap-1">
        <strong>{streamer.name}</strong>
        <span className="text-sm break-all text-muted-foreground">{streamer.baseUrl}</span>
        <span className="text-sm text-muted-foreground">
          {streamer.headers.length > 0 ? streamer.headers.map((header) => header.name).join(", ") : t("admin.noHeaders")}
        </span>
      </div>
      {streamer.headers.map((header) => (
        <Button
          key={header.name}
          type="button"
          variant="outline"
          onClick={() =>
            run(() =>
              callAction("saveStreamer", {
                id: streamer.id,
                name: streamer.name,
                baseUrl: streamer.baseUrl,
                headers: kept.filter((item) => item.name !== header.name),
              }),
            )
          }
        >
          {t("admin.removeHeader")} {header.name}
        </Button>
      ))}
      <Field label={t("admin.headerNameLabel")} hint={t("admin.headerNameHint")} required>
        <Input
          id={`ym-header-name-${streamer.id}`}
          aria-label={t("admin.headerNameLabel")}
          value={headerName}
          placeholder="Authorization"
          autoComplete="off"
          onChange={(event) => setHeaderName(event.target.value)}
        />
      </Field>
      <Field label={t("admin.headerValueLabel")} hint={t("admin.headerValueHint")} required>
        <Input
          id={`ym-header-value-${streamer.id}`}
          aria-label={t("admin.headerValueLabel")}
          type="password"
          value={headerValue}
          placeholder="Bearer token"
          autoComplete="new-password"
          onChange={(event) => setHeaderValue(event.target.value)}
        />
      </Field>
      <TestControl
        onTest={() => callAction("testStreamer", { id: streamer.id })}
        before={
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              run(async () => {
                const result = await callAction("saveStreamer", {
                  id: streamer.id,
                  name: streamer.name,
                  baseUrl: streamer.baseUrl,
                  headers: [...kept, { name: headerName, value: headerValue }],
                });

                setHeaderName("");
                setHeaderValue("");

                return result;
              })
            }
          >
            {t("admin.add")}
          </Button>
        }
      >
        <Button type="button" variant="destructive" onClick={() => run(() => callAction("deleteStreamer", { id: streamer.id }))}>
          {t("admin.delete")}
        </Button>
      </TestControl>
    </div>
  );
};

const StreamersTab = () => {
  const { config, error, run, t } = useAdminConfig();
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [headers, setHeaders] = useState<{ name: string; value: string }[]>([]);

  if (!config) return <AdminFrame title={t("admin.tabStreamers")}>{error}</AdminFrame>;

  return (
    <AdminFrame title={t("admin.tabStreamers")}>
      {config.streamers.length > 0 ? (
        <SettingsSection title={t("admin.sectionSavedStreamers")}>
          <div className="flex flex-col gap-3">
            {config.streamers.map((streamer) => (
              <StreamerCard key={streamer.id} streamer={streamer} run={run} />
            ))}
          </div>
        </SettingsSection>
      ) : null}
      <SettingsSection title={t("admin.sectionAddStreamer")} description={t("admin.streamerHelp")}>
        <Field label={t("admin.name")} hint={t("admin.streamerNameHint")} required>
          <Input id="ym-streamer-name" aria-label={t("admin.name")} value={name} placeholder="YDLS" onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label={t("admin.url")} hint={t("admin.streamerUrlHint")} required>
          <Input
            id="ym-streamer-url"
            aria-label={t("admin.url")}
            value={baseUrl}
            placeholder="https://ydls.example/yt"
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </Field>
        <Block title={t("admin.headers")}>
          {headers.map((header, index) => (
            <div key={index} className="flex flex-col gap-3 rounded-lg border border-border p-3">
              <div className="text-sm font-medium">{t("admin.headerRow", { n: index + 1 })}</div>
              <Field label={t("admin.headerNameLabel")} hint={t("admin.headerNameHint")} required>
                <Input
                  aria-label={t("admin.headerNameLabel")}
                  value={header.name}
                  placeholder="Authorization"
                  autoComplete="off"
                  onChange={(event) =>
                    setHeaders((current) =>
                      current.map((item, itemIndex) => (itemIndex === index ? { ...item, name: event.target.value } : item)),
                    )
                  }
                />
              </Field>
              <Field label={t("admin.headerValueLabel")} hint={t("admin.headerValueHint")} required>
                <Input
                  aria-label={t("admin.headerValueLabel")}
                  type="password"
                  value={header.value}
                  placeholder="Bearer token"
                  autoComplete="new-password"
                  onChange={(event) =>
                    setHeaders((current) =>
                      current.map((item, itemIndex) => (itemIndex === index ? { ...item, value: event.target.value } : item)),
                    )
                  }
                />
              </Field>
              <Button type="button" variant="outline" onClick={() => setHeaders((current) => current.filter((_, itemIndex) => itemIndex !== index))}>
                {t("admin.removeHeader")}
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" onClick={() => setHeaders((current) => [...current, emptyHeader()])}>
            {t("admin.add")}
          </Button>
        </Block>
        <Button
          type="button"
          onClick={() =>
            run(async () => {
              const result = await callAction("saveStreamer", {
                name,
                baseUrl,
                headers: headers.filter((header) => header.name.trim() || header.value),
              });

              setName("");
              setBaseUrl("");
              setHeaders([]);

              return result;
            })
          }
        >
          {t("admin.add")}
        </Button>
      </SettingsSection>
      {error ? <p role="alert">{error}</p> : null}
    </AdminFrame>
  );
};

const SourceCard = ({
  provider,
  config,
  run,
}: {
  provider: PublicProvider;
  config: PublicConfig;
  run: (work: () => Promise<{ config: PublicConfig }>) => Promise<void>;
}) => {
  const t = usePluginT();
  const [enabled, setEnabled] = useState(provider.enabled);
  const [proxy, setProxy] = useState(provider.proxy);
  const [artworkProxy, setArtworkProxy] = useState(provider.artworkProxy);
  const [clientId, setClientId] = useState(provider.clientId);
  const [secret, setSecret] = useState("");
  const [clearSecret, setClearSecret] = useState(false);
  const [refresh, setRefresh] = useState("");
  const [clearRefresh, setClearRefresh] = useState(false);
  const [streaming, setStreaming] = useState(provider.streaming);

  useEffect(() => {
    setEnabled(provider.enabled);
    setProxy(provider.proxy);
    setArtworkProxy(provider.artworkProxy);
    setClientId(provider.clientId);
    setStreaming(provider.streaming);
    setSecret("");
    setClearSecret(false);
    setRefresh("");
    setClearRefresh(false);
  }, [provider]);

  const providerName = t(providerLabel(provider.id));

  return (
    <SettingsSection title={providerName}>
      <Field label={t("admin.enabled")} hint={t("admin.enabledHint")}>
        <Switch id={`${provider.id}-enabled`} checked={enabled} onCheckedChange={setEnabled} />
      </Field>
      <Field label={t("admin.metadataProxy")} hint={t("admin.metadataProxyHint")}>
        <ChoiceSelect
          id={`${provider.id}-proxy`}
          label={t("admin.metadataProxy")}
          value={proxy}
          options={proxyChoices(config, true).map((choice) => ({ id: choice.id, label: choiceText(choice, t) }))}
          onChange={setProxy}
        />
      </Field>
      <p className="text-sm text-muted-foreground">{t("admin.effective", { proxy: effectiveLabel(provider.effective, t) })}</p>
      <Field label={t("admin.artworkProxy")} hint={t("admin.sourceArtworkProxyHint")}>
        <ChoiceSelect
          id={`${provider.id}-artwork-proxy`}
          label={t("admin.artworkProxy")}
          value={artworkProxy}
          options={artworkProxyChoices(config, true).map((choice) => ({ id: choice.id, label: choiceText(choice, t) }))}
          onChange={setArtworkProxy}
        />
      </Field>
      <p className="text-sm text-muted-foreground">{t("admin.artworkEffective", { route: provider.artworkEffective.kind === "disabled" ? t("admin.artworkDisabled") : effectiveLabel(provider.artworkEffective, t) })}</p>
      {provider.id === "yandex" ? (
        <Block title={t("admin.sectionCredentials")}>
          <p className="text-sm text-muted-foreground">{provider.secretConfigured ? t("admin.secretConfigured") : t("admin.secretEmpty")}</p>
          <Field label={t("admin.token")} hint={t("admin.tokenHint")} required>
            <Input id="ym-yandex-token" aria-label={t("admin.token")} type="password" value={secret} autoComplete="new-password" onChange={(event) => setSecret(event.target.value)} />
          </Field>
          <CheckField
            id="ym-yandex-clear"
            label={t("admin.clearSecret")}
            hint={t("admin.clearSecretHint")}
            checked={clearSecret}
            onChange={setClearSecret}
          />
        </Block>
      ) : null}
      {provider.id === "spotify" ? (
        <Block title={t("admin.sectionCredentials")}>
          <Field label={t("admin.clientId")} hint={t("admin.clientIdHint")} required>
            <Input
              id="ym-spotify-id"
              aria-label={t("admin.clientId")}
              value={clientId}
              placeholder="0123456789abcdef0123456789abcdef"
              onChange={(event) => setClientId(event.target.value)}
            />
          </Field>
          <p className="text-sm text-muted-foreground">{provider.secretConfigured ? t("admin.secretConfigured") : t("admin.secretEmpty")}</p>
          <Field label={t("admin.clientSecret")} hint={t("admin.clientSecretHint")} required>
            <Input id="ym-spotify-secret" aria-label={t("admin.clientSecret")} type="password" value={secret} autoComplete="new-password" onChange={(event) => setSecret(event.target.value)} />
          </Field>
          <CheckField
            id="ym-spotify-clear-secret"
            label={t("admin.clearSecret")}
            hint={t("admin.clearSecretHint")}
            checked={clearSecret}
            onChange={setClearSecret}
          />
          <Field label={t("admin.refreshToken")} hint={t("admin.refreshHelp")}>
            <p className="text-sm text-muted-foreground">{provider.refreshConfigured ? t("admin.refreshSaved") : t("admin.refreshEmpty")}</p>
            <Input
              id="ym-spotify-refresh"
              aria-label={t("admin.refreshToken")}
              type="password"
              value={refresh}
              autoComplete="new-password"
              onChange={(event) => setRefresh(event.target.value)}
            />
          </Field>
          <CheckField
            id="ym-spotify-clear-refresh"
            label={t("admin.clearRefresh")}
            hint={t("admin.clearRefreshHint")}
            checked={clearRefresh}
            onChange={setClearRefresh}
          />
        </Block>
      ) : null}
      {provider.id !== "yandex" ? (
        <Block
          title={t("admin.sectionStreaming")}
          hint={t(provider.id === "spotify" ? "admin.spotifyStreamingHelp" : "admin.streamingHelp")}
        >
          {streaming === null ? <p className="text-sm text-muted-foreground">{t("admin.defaultStreamingNote")}</p> : null}
          <Button type="button" variant="outline" onClick={() => setStreaming(null)}>
            {t("admin.useDefault")}
          </Button>
          {(streaming ?? []).map((entry, index) => (
            <div key={entry.id} className="flex flex-col gap-3 rounded-lg border border-border p-3">
              <div className="text-sm font-medium">{t("admin.streamingEntry", { n: index + 1 })}</div>
              <Field label={t("admin.mode")} hint={t("admin.modeHint")} required>
                <ChoiceSelect
                  label={t("admin.mode")}
                  value={entry.mode}
                  options={[
                    { id: "yt-dlp", label: "yt-dlp" },
                    { id: "ydls", label: "YDLS" },
                  ]}
                  onChange={(next) => {
                    const mode = next === "ydls" ? "ydls" : "yt-dlp";

                    setStreaming((current) =>
                      (current ?? []).map((item, itemIndex) =>
                        itemIndex === index ? { ...item, mode, proxy: mode === "ydls" ? "direct" : item.proxy } : item,
                      ),
                    );
                  }}
                />
              </Field>
              <Field label={t("admin.generalProxy")} hint={t(entry.mode === "ydls" ? "admin.ydlsProxyHint" : "admin.ytdlpProxyHint")}>
                <ChoiceSelect
                  label={t("admin.generalProxy")}
                  value={entry.proxy}
                  options={proxyChoices(config, entry.mode !== "ydls", entry.mode === "yt-dlp" ? "any" : "js").map((choice) => ({
                    id: choice.id,
                    label: choiceText(choice, t),
                  }))}
                  onChange={(next) =>
                    setStreaming((current) =>
                      (current ?? []).map((item, itemIndex) =>
                        itemIndex === index ? { ...item, proxy: next } : item,
                      ),
                    )
                  }
                />
              </Field>
              {entry.mode === "ydls" ? (
                <Field label={t("admin.streamer")} hint={t("admin.streamerPickHint")} required>
                  <ChoiceSelect
                    label={t("admin.streamer")}
                    value={entry.streamerId ?? ""}
                    placeholder={t("admin.streamer")}
                    options={config.streamers.map((streamer) => ({ id: streamer.id, label: streamer.name }))}
                    onChange={(next) =>
                      setStreaming((current) =>
                        (current ?? []).map((item, itemIndex) =>
                          itemIndex === index ? { ...item, streamerId: next } : item,
                        ),
                      )
                    }
                  />
                </Field>
              ) : null}
              <p className="text-sm text-muted-foreground">{t("admin.effective", { proxy: effectiveLabel(entry.effective, t) })}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => setStreaming((current) => (current ?? []).filter((_, itemIndex) => itemIndex !== index))}
              >
                {t("admin.delete")}
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setStreaming((current) => [
                ...(current ?? []),
                {
                  id: `new-${current?.length ?? 0}`,
                  mode: "yt-dlp",
                  proxy: "inherit",
                  streamerId: null,
                  effective: provider.effective,
                },
              ])
            }
          >
            {t("admin.add")}
          </Button>
        </Block>
      ) : null}
      <Button
        type="button"
        onClick={() =>
          run(() =>
            callAction("saveSource", {
              id: provider.id,
              enabled,
              proxy,
              artworkProxy,
              token: provider.id === "yandex" ? secret : undefined,
              clearToken: provider.id === "yandex" ? clearSecret : undefined,
              clientId: provider.id === "spotify" ? clientId : undefined,
              clientSecret: provider.id === "spotify" ? secret : undefined,
              clearClientSecret: provider.id === "spotify" ? clearSecret : undefined,
              refreshToken: provider.id === "spotify" ? refresh : undefined,
              clearRefreshToken: provider.id === "spotify" ? clearRefresh : undefined,
              streaming: provider.id === "yandex" ? undefined : streaming,
            }),
          )
        }
      >
        {t("admin.save")}
      </Button>
    </SettingsSection>
  );
};

const providerLabel = (id: MusicSourceId): string =>
  `provider.${id}`;

const SourcesTab = () => {
  const { config, error, run, t } = useAdminConfig();
  const [selected, setSelected] = useState<MusicSourceId>("youtube");

  if (!config) return <AdminFrame title={t("admin.tabSources")}>{error}</AdminFrame>;

  const provider = config.providers.find((item) => item.id === selected) ?? config.providers[0];

  return (
    <AdminFrame title={t("admin.tabSources")}>
      <SettingsSection title={t("admin.pickService")} description={t("admin.pickServiceHint")}>
        <Field label={t("admin.pickService")} required>
          <ChoiceSelect
            id="ym-source-service"
            label={t("admin.pickService")}
            value={provider?.id ?? selected}
            options={config.providers.map((item) => ({
              id: item.id,
              label: t(providerLabel(item.id)),
            }))}
            onChange={(next) => {
              if (next !== "youtube" && next !== "spotify" && next !== "soundcloud" && next !== "yandex") return;

              setSelected(next);
            }}
          />
        </Field>
      </SettingsSection>
      {provider ? <SourceCard key={provider.id} provider={provider} config={config} run={run} /> : null}
      {error ? <p role="alert">{error}</p> : null}
    </AdminFrame>
  );
};

type DiagnosticProvider = MusicSourceId;

type DiagnosticRow = {
  id: DiagnosticStepId;
  phase: "wait" | "run" | "done";
  ok: boolean;
  lines: { key: string; params?: Record<string, string | number> }[];
};

const STEP_TITLE: Record<DiagnosticStepId, string> = {
  disabled: "diag.step.disabled",
  connection: "diag.step.connection",
  auth: "diag.step.auth",
  api: "diag.step.api",
  match: "diag.step.match",
  stream: "diag.step.stream",
};

const diagnosticPlan = (provider: DiagnosticProvider, enabled: boolean): DiagnosticStepId[] => {
  const steps: DiagnosticStepId[] = [];

  if (!enabled) steps.push("disabled");

  steps.push("connection");

  if (provider === "spotify" || provider === "yandex") steps.push("auth");

  steps.push("api");

  if (provider === "spotify") steps.push("match");

  steps.push("stream");

  return steps;
};

const DiagnosticTab = () => {
  const { config, error, t } = useAdminConfig();
  const [provider, setProvider] = useState<DiagnosticProvider>("youtube");
  const [running, setRunning] = useState(false);
  const [rows, setRows] = useState<DiagnosticRow[] | null>(null);
  const generation = useRef(0);

  const finishRow = (token: number, index: number, ok: boolean, lines: DiagnosticRow["lines"]) => {
    if (generation.current !== token) return;

    setRows(
      (current) =>
        current?.map((row, rowIndex) => (rowIndex === index ? { ...row, phase: "done", ok, lines } : row)) ?? current,
    );
  };

  return (
    <AdminFrame title={t("admin.tabDiagnostic")}>
      <SettingsSection title={t("diag.service")} description={t("diag.serviceHint")}>
        <Field label={t("diag.service")} required>
          <ChoiceSelect
            id="ym-diagnostic-service"
            label={t("diag.service")}
            value={provider}
            options={(["youtube", "spotify", "soundcloud", "yandex"] as const).map((id) => ({
              id,
              label: t(providerLabel(id)),
            }))}
            onChange={(next) => {
              if (next !== "youtube" && next !== "spotify" && next !== "soundcloud" && next !== "yandex") return;

              generation.current += 1;
              setRunning(false);
              setProvider(next);
              setRows(null);
            }}
          />
        </Field>
        <Button
          type="button"
          disabled={running || !config}
          onClick={() => {
            if (!config) return;

            const saved = config.providers.find((item) => item.id === provider);
            const steps = diagnosticPlan(provider, saved?.enabled !== false);
            const token = generation.current + 1;

            generation.current = token;
            setRunning(true);
            setRows(
              steps.map((id, index) => ({
                id,
                phase: index === 0 ? "run" : "wait",
                ok: false,
                lines: [],
              })),
            );

            void (async () => {
              let mediaUrl: string | null = null;
              let trackId: string | null = null;

              for (let index = 0; index < steps.length; index += 1) {
                if (generation.current !== token) return;

                const id = steps[index];

                if (!id) continue;

                setRows(
                  (current) =>
                    current?.map((row, rowIndex) => (rowIndex === index ? { ...row, phase: "run" } : row)) ?? current,
                );

                try {
                  const result =
                    id === "disabled"
                      ? {
                          step: {
                            ok: false,
                            title: { key: "diag.step.disabled" },
                            lines: [{ key: "diag.disabled" }],
                          },
                          mediaUrl: null,
                          trackId: null,
                        }
                      : await callAction("runDiagnostic", { provider, step: id, mediaUrl, trackId });

                  if (result.mediaUrl) mediaUrl = result.mediaUrl;
                  if (result.trackId) trackId = result.trackId;

                  finishRow(token, index, result.step.ok, result.step.lines);
                } catch (reason) {
                  const raw = reason instanceof Error ? reason.message : "";
                  const parsed = parseUserText(raw);

                  finishRow(
                    token,
                    index,
                    false,
                    parsed
                      ? [{ key: parsed.key, params: parsed.params }]
                      : [{ key: "diag.detail", params: { detail: raw.slice(0, 400) || "Error" } }],
                  );
                }
              }

              if (generation.current === token) setRunning(false);
            })();
          }}
        >
          {running ? t("diag.running") : t("diag.run")}
        </Button>
        {rows ? (
          <div className="flex flex-col gap-3 rounded-lg border border-border p-3" role="status">
            {rows.map((row) => (
              <div key={row.id}>
                <div className="text-sm font-medium">
                  {t(row.phase === "run" ? "diag.mark.run" : row.phase === "wait" ? "diag.mark.wait" : row.ok ? "diag.mark.ok" : "diag.mark.fail")}{" "}
                  {t(STEP_TITLE[row.id])}
                </div>
                {row.phase === "run" ? <p className="text-sm text-muted-foreground">{t("diag.checking")}</p> : null}
                {row.phase === "done"
                  ? row.lines.map((line, lineIndex) => (
                      <p key={lineIndex} className="text-sm text-muted-foreground">
                        {t(line.key, line.params ?? {})}
                      </p>
                    ))
                  : null}
              </div>
            ))}
          </div>
        ) : null}
      </SettingsSection>
      {error ? <p role="alert">{error}</p> : null}
    </AdminFrame>
  );
};

const tabs = [
  { id: "general", label: "General", component: GeneralTab },
  { id: "sources", label: "Sources", component: SourcesTab },
  { id: "proxies", label: "Proxies", component: ProxiesTab },
  { id: "streamers", label: "YDLS", component: StreamersTab },
  { id: "diagnostic", label: "Diagnostic", component: DiagnosticTab },
];

export { tabs };
export type { MusicSourceId };
