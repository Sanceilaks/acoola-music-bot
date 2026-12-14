import { Group, Switch } from "@sharkord/ui";
import { useUserData } from "@sharkord/plugin-sdk/client";
import { useEffect, useState } from "react";
import type { TSharkord } from "../contract";
import { usePluginT } from "./i18n";

const UserPreferences = () => {
  const t = usePluginT();
  const { data, loading, save } = useUserData<TSharkord>();
  const [hideCredit, setHideCredit] = useState(false);

  useEffect(() => {
    setHideCredit(data.hideCredit === true);
  }, [data.hideCredit]);

  const change = (next: boolean) => {
    setHideCredit(next);
    void save({ ...data, hideCredit: next });
  };

  return (
    <Group
      label={t("settings.hideCredit")}
      description={t("settings.hideCreditHint")}
    >
      <Switch
        checked={hideCredit}
        disabled={loading}
        onCheckedChange={change}
        aria-label={t("settings.hideCredit")}
      />
    </Group>
  );
};

export { UserPreferences };
