import {
  PluginSlot,
  type TPluginComponentsMapBySlotId,
} from "@sharkord/plugin-sdk";
import "./i18n";
import { tabs } from "./admin";
import { Player } from "./player";
import { UserPreferences } from "./user-settings";

const components: TPluginComponentsMapBySlotId = {
  [PluginSlot.TOPBAR_RIGHT]: [Player],
  [PluginSlot.USER_SETTINGS]: [UserPreferences],
};

export { components, tabs };
