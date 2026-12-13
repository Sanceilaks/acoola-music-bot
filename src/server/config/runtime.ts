import { defaultConfig, normalizeConfig, type StoredConfig } from "./model";

let current: StoredConfig = defaultConfig();
let chain: Promise<void> = Promise.resolve();

const getConfig = (): StoredConfig => current;

const replaceConfig = (config: StoredConfig): void => {
  current = normalizeConfig(config);
};

const updateConfig = async (
  mutate: (config: StoredConfig) => StoredConfig,
  persist: (config: StoredConfig) => Promise<void>,
): Promise<StoredConfig> => {
  const run = chain.then(async () => {
    const next = mutate(current);

    await persist(next);
    current = next;

    return next;
  });

  chain = run.then(
    () => undefined,
    () => undefined,
  );

  return run;
};

export { getConfig, replaceConfig, updateConfig };
