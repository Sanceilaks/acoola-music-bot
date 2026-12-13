import { useEffect, useState, type ReactNode } from "react";
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@sharkord/ui";
import type { MusicSourceId, PublicConfig, PublicProvider } from "../contract";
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
  <div style={{ display: "grid", gap: 16, padding: 16, maxWidth: 760 }}>
    <h2 style={{ margin: 0, fontSize: 18 }}>{title}</h2>
    {children}
  </div>
);

const useAdminConfig = () => {
  const t = usePluginT();
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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

  return { config, error, notice, run, setNotice, t };
};

const isJsProxy = (url: string): boolean => {
  try {
    const protocol = new URL(url).protocol;

    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const proxyChoices = (config: PublicConfig, allowInherit: boolean, transport: "js" | "any" = "js") => [
  ...(allowInherit ? [{ id: "inherit", label: "admin.inherit" }] : []),
  { id: "direct", label: "admin.direct" },
  ...config.proxies
    .filter((proxy) => transport === "any" || isJsProxy(proxy.url))
    .map((proxy) => ({ id: proxy.id, label: proxy.name })),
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
  const { config, error, notice, run, setNotice, t } = useAdminConfig();
  const [bitrate, setBitrate] = useState("128k");
  const [globalProxy, setGlobalProxy] = useState("direct");

  useEffect(() => {
    if (!config) return;

    setBitrate(config.bitrate);
    setGlobalProxy(config.globalProxy);
  }, [config]);

  if (!config) return <AdminFrame title={t("admin.tabGeneral")}>{error}</AdminFrame>;

  return (
    <AdminFrame title={t("admin.tabGeneral")}>
      <Label htmlFor="ym-bitrate">{t("admin.generalBitrate")}</Label>
      <Input id="ym-bitrate" value={bitrate} onChange={(event) => setBitrate(event.target.value)} />
      <Label htmlFor="ym-global-proxy">{t("admin.generalProxy")}</Label>
      <ChoiceSelect
        id="ym-global-proxy"
        label={t("admin.generalProxy")}
        value={globalProxy}
        options={proxyChoices(config, false).map((choice) => ({ id: choice.id, label: choiceText(choice, t) }))}
        onChange={setGlobalProxy}
      />
      <p>{t("admin.effective", { proxy: effectiveLabel(config.globalEffective, t) })}</p>
      <Button
        type="button"
        onClick={() => run(() => callAction("saveGeneral", { bitrate, globalProxy }))}
      >
        {t("admin.save")}
      </Button>
      {error ? <p role="alert">{error}</p> : null}
    </AdminFrame>
  );
};

const ProxiesTab = () => {
  const { config, error, notice, run, setNotice, t } = useAdminConfig();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  if (!config) return <AdminFrame title={t("admin.tabProxies")}>{error}</AdminFrame>;

  return (
    <AdminFrame title={t("admin.tabProxies")}>
      <p>{t("admin.proxyHelp")}</p>
      {config.proxies.map((proxy) => (
        <div key={proxy.id} style={{ display: "grid", gap: 8 }}>
          <strong>{proxy.name}</strong>
          <span>{proxy.url}</span>
          <span>{proxy.passwordConfigured ? t("admin.secretConfigured") : t("admin.secretEmpty")}</span>
          <Button type="button" variant="outline" onClick={() => callAction("testProxy", { id: proxy.id }).then((result) => setNotice(t(result.message.key, result.message.params ?? {})), () => setNotice(t("admin.testFailed")))}>
            {t("admin.test")}
          </Button>
          <Button type="button" variant="destructive" onClick={() => run(() => callAction("deleteProxy", { id: proxy.id }))}>
            {t("admin.delete")}
          </Button>
        </div>
      ))}
      <Label htmlFor="ym-proxy-name">{t("admin.name")}</Label>
      <Input id="ym-proxy-name" value={name} onChange={(event) => setName(event.target.value)} />
      <Label htmlFor="ym-proxy-url">{t("admin.url")}</Label>
      <Input id="ym-proxy-url" value={url} onChange={(event) => setUrl(event.target.value)} />
      <Label htmlFor="ym-proxy-user">{t("admin.username")}</Label>
      <Input id="ym-proxy-user" value={username} onChange={(event) => setUsername(event.target.value)} />
      <Label htmlFor="ym-proxy-pass">{t("admin.password")}</Label>
      <Input id="ym-proxy-pass" type="password" value={password} autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} />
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
      {notice ? <p>{notice}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </AdminFrame>
  );
};

const emptyHeader = (): { name: string; value: string } => ({ name: "", value: "" });

const StreamerCard = ({
  streamer,
  run,
  setNotice,
}: {
  streamer: PublicConfig["streamers"][number];
  run: (work: () => Promise<{ config: PublicConfig }>) => Promise<void>;
  setNotice: (notice: string) => void;
}) => {
  const t = usePluginT();
  const [headerName, setHeaderName] = useState("");
  const [headerValue, setHeaderValue] = useState("");
  const kept = streamer.headers.map((header) => ({ name: header.name }));

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <strong>{streamer.name}</strong>
      <span>{streamer.baseUrl}</span>
      <span>{streamer.headers.length > 0 ? streamer.headers.map((header) => header.name).join(", ") : t("admin.noHeaders")}</span>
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
      <Label htmlFor={`ym-header-name-${streamer.id}`}>{t("admin.headers")}</Label>
      <Input id={`ym-header-name-${streamer.id}`} value={headerName} autoComplete="off" onChange={(event) => setHeaderName(event.target.value)} />
      <Input
        id={`ym-header-value-${streamer.id}`}
        type="password"
        value={headerValue}
        autoComplete="new-password"
        onChange={(event) => setHeaderValue(event.target.value)}
      />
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
      <Button type="button" variant="outline" onClick={() => callAction("testStreamer", { id: streamer.id }).then((result) => setNotice(t(result.message.key, result.message.params ?? {})), () => setNotice(t("admin.testFailed")))}>
        {t("admin.test")}
      </Button>
      <Button type="button" variant="destructive" onClick={() => run(() => callAction("deleteStreamer", { id: streamer.id }))}>
        {t("admin.delete")}
      </Button>
    </div>
  );
};

const StreamersTab = () => {
  const { config, error, notice, run, setNotice, t } = useAdminConfig();
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [headers, setHeaders] = useState<{ name: string; value: string }[]>([]);

  if (!config) return <AdminFrame title={t("admin.tabStreamers")}>{error}</AdminFrame>;

  return (
    <AdminFrame title={t("admin.tabStreamers")}>
      <p>{t("admin.streamerHelp")}</p>
      {config.streamers.map((streamer) => (
        <StreamerCard key={streamer.id} streamer={streamer} run={run} setNotice={setNotice} />
      ))}
      <Label htmlFor="ym-streamer-name">{t("admin.name")}</Label>
      <Input id="ym-streamer-name" value={name} onChange={(event) => setName(event.target.value)} />
      <Label htmlFor="ym-streamer-url">{t("admin.url")}</Label>
      <Input id="ym-streamer-url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
      <span>{t("admin.headers")}</span>
      {headers.map((header, index) => (
        <div key={index} style={{ display: "grid", gap: 8 }}>
          <Input
            aria-label={t("admin.headers")}
            value={header.name}
            autoComplete="off"
            onChange={(event) =>
              setHeaders((current) =>
                current.map((item, itemIndex) => (itemIndex === index ? { ...item, name: event.target.value } : item)),
              )
            }
          />
          <Input
            type="password"
            value={header.value}
            autoComplete="new-password"
            onChange={(event) =>
              setHeaders((current) =>
                current.map((item, itemIndex) => (itemIndex === index ? { ...item, value: event.target.value } : item)),
              )
            }
          />
          <Button type="button" variant="outline" onClick={() => setHeaders((current) => current.filter((_, itemIndex) => itemIndex !== index))}>
            {t("admin.removeHeader")}
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" onClick={() => setHeaders((current) => [...current, emptyHeader()])}>
        {t("admin.add")}
      </Button>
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
      {notice ? <p>{notice}</p> : null}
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
  const [clientId, setClientId] = useState(provider.clientId);
  const [secret, setSecret] = useState("");
  const [clearSecret, setClearSecret] = useState(false);
  const [refresh, setRefresh] = useState("");
  const [clearRefresh, setClearRefresh] = useState(false);
  const [matching, setMatching] = useState(provider.matching);
  const [streaming, setStreaming] = useState(provider.streaming);

  useEffect(() => {
    setEnabled(provider.enabled);
    setProxy(provider.proxy);
    setClientId(provider.clientId);
    setMatching(provider.matching);
    setStreaming(provider.streaming);
    setSecret("");
    setClearSecret(false);
    setRefresh("");
    setClearRefresh(false);
  }, [provider]);

  return (
    <section style={{ display: "grid", gap: 8, padding: 12, border: "1px solid var(--border)", borderRadius: 12 }}>
      <h3 style={{ margin: 0 }}>{t(provider.id === "youtube" ? "provider.youtube" : provider.id === "spotify" ? "provider.spotify" : "provider.yandex")}</h3>
      <Label htmlFor={`${provider.id}-enabled`}>{t("admin.enabled")}</Label>
      <Switch id={`${provider.id}-enabled`} checked={enabled} onCheckedChange={setEnabled} />
      <Label htmlFor={`${provider.id}-proxy`}>{t("admin.metadataProxy")}</Label>
      <ChoiceSelect
        id={`${provider.id}-proxy`}
        label={t("admin.metadataProxy")}
        value={proxy}
        options={proxyChoices(config, true).map((choice) => ({ id: choice.id, label: choiceText(choice, t) }))}
        onChange={setProxy}
      />
      <p>{t("admin.effective", { proxy: effectiveLabel(provider.effective, t) })}</p>
      {provider.id === "yandex" ? (
        <>
          <p>{provider.secretConfigured ? t("admin.secretConfigured") : t("admin.secretEmpty")}</p>
          <Label htmlFor="ym-yandex-token">{t("admin.token")}</Label>
          <Input id="ym-yandex-token" type="password" value={secret} autoComplete="new-password" onChange={(event) => setSecret(event.target.value)} />
        </>
      ) : null}
      {provider.id === "spotify" ? (
        <>
          <p>{t("admin.matchingHelp")}</p>
          <Label htmlFor="ym-spotify-match">{t("admin.matching")}</Label>
          <Switch id="ym-spotify-match" checked={matching} onCheckedChange={setMatching} />
          <Label htmlFor="ym-spotify-id">{t("admin.clientId")}</Label>
          <Input id="ym-spotify-id" value={clientId} onChange={(event) => setClientId(event.target.value)} />
          <p>{provider.secretConfigured ? t("admin.secretConfigured") : t("admin.secretEmpty")}</p>
          <Label htmlFor="ym-spotify-secret">{t("admin.clientSecret")}</Label>
          <Input id="ym-spotify-secret" type="password" value={secret} autoComplete="new-password" onChange={(event) => setSecret(event.target.value)} />
          <p>{t("admin.refreshHelp")}</p>
          <p>{provider.refreshConfigured ? t("admin.refreshSaved") : t("admin.refreshEmpty")}</p>
          <Label htmlFor="ym-spotify-refresh">{t("admin.refreshToken")}</Label>
          <Input
            id="ym-spotify-refresh"
            type="password"
            value={refresh}
            autoComplete="new-password"
            onChange={(event) => setRefresh(event.target.value)}
          />
          <label>
            <input type="checkbox" checked={clearRefresh} onChange={(event) => setClearRefresh(event.target.checked)} />{" "}
            {t("admin.clearRefresh")}
          </label>
        </>
      ) : null}
      {provider.id !== "yandex" ? (
        <>
          <p>{t("admin.streamingHelp")}</p>
          <Button type="button" variant="outline" onClick={() => setStreaming(null)}>
            {t("admin.useDefault")}
          </Button>
          {(streaming ?? []).map((entry, index) => (
            <div key={entry.id} style={{ display: "grid", gap: 8 }}>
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
              {entry.mode === "ydls" ? (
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
              ) : null}
              <p>{t("admin.effective", { proxy: effectiveLabel(entry.effective, t) })}</p>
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
        </>
      ) : null}
      <label>
        <input type="checkbox" checked={clearSecret} onChange={(event) => setClearSecret(event.target.checked)} />{" "}
        {t("admin.clearSecret")}
      </label>
      <Button
        type="button"
        onClick={() =>
          run(() =>
            callAction("saveSource", {
              id: provider.id,
              enabled,
              proxy,
              token: provider.id === "yandex" ? secret : undefined,
              clearToken: provider.id === "yandex" ? clearSecret : undefined,
              clientId: provider.id === "spotify" ? clientId : undefined,
              clientSecret: provider.id === "spotify" ? secret : undefined,
              clearClientSecret: provider.id === "spotify" ? clearSecret : undefined,
              refreshToken: provider.id === "spotify" ? refresh : undefined,
              clearRefreshToken: provider.id === "spotify" ? clearRefresh : undefined,
              matching: provider.id === "spotify" ? matching : undefined,
              streaming: provider.id === "yandex" ? undefined : streaming,
            }),
          )
        }
      >
        {t("admin.save")}
      </Button>
    </section>
  );
};

const SourcesTab = () => {
  const { config, error, notice, run, setNotice, t } = useAdminConfig();

  if (!config) return <AdminFrame title={t("admin.tabSources")}>{error}</AdminFrame>;

  return (
    <AdminFrame title={t("admin.tabSources")}>
      {config.providers.map((provider) => (
        <SourceCard key={provider.id} provider={provider} config={config} run={run} />
      ))}
      {error ? <p role="alert">{error}</p> : null}
    </AdminFrame>
  );
};

const tabs = [
  { id: "general", label: "General", component: GeneralTab },
  { id: "sources", label: "Sources", component: SourcesTab },
  { id: "proxies", label: "Proxies", component: ProxiesTab },
  { id: "streamers", label: "YDLS", component: StreamersTab },
];

export { tabs };
export type { MusicSourceId };
