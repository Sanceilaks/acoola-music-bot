const DEFAULT_SEARCH_RESULT_LIMIT = 20;
const MAX_SEARCH_RESULT_LIMIT = 40;

const isSearchResultLimit = (value: unknown): value is number =>
	typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SEARCH_RESULT_LIMIT;

const searchMode = ({ enabled, live }: { enabled: boolean; live: boolean }): "direct" | "manual" | "live" => {
	if (!enabled)
		return "direct";

	return live ? "live" : "manual";
};

export { DEFAULT_SEARCH_RESULT_LIMIT, MAX_SEARCH_RESULT_LIMIT, isSearchResultLimit, searchMode };
