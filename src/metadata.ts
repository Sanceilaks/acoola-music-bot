export type GlobalMetadataSource = "provider" | string[];
export type MetadataSource = "inherit" | GlobalMetadataSource;

export const metadataSourceValues = (source: MetadataSource): string[] =>
	Array.isArray(source) ? source : [source];

export const selectMetadataSource = (current: MetadataSource, selected: string[]): MetadataSource => {
	const added = selected.find((id) =>
		!metadataSourceValues(current).includes(id));

	if (added === "provider" || added === "inherit")
		return added;

	const servers = selected.filter((id) =>
		id !== "provider" && id !== "inherit");

	if (servers.length)
		return [...new Set(servers)];

	if (selected.includes("inherit") || current === "inherit")
		return "inherit";

	return "provider";
};
