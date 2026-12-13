import {
  PluginSlot,
  type TPluginComponentsMapBySlotId,
} from "@sharkord/plugin-sdk";
import "./i18n";
import { tabs } from "./admin";
import { Player } from "./player";

const components: TPluginComponentsMapBySlotId = {
  [PluginSlot.TOPBAR_RIGHT]: [Player],
};

export { components, tabs };
