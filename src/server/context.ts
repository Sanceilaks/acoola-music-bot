import type { PluginContext } from "@sharkord/plugin-sdk";
import type { TSharkord } from "../contract";
import type { PlaybackRuntime } from "./sources/types";

type TMusicContext = PluginContext<TSharkord>;

type TCleanupContext = Pick<TMusicContext, "logger"> &
  Partial<Pick<TMusicContext, "push">>;

type PlaybackSettings = PlaybackRuntime;

export type { PlaybackSettings, TCleanupContext, TMusicContext };
