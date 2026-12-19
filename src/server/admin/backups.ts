import { createHash, randomUUID } from "node:crypto";
import { userError } from "../../i18n/text";
import { exportSettings, prepareSettingsImport, readSettingsBackup } from "../config/backup";
import type { StoredConfig } from "../config/model";
import { configSecrets, diagnosticDetail } from "../net/error-detail";
import type { TMusicContext } from "../context";

const fingerprint = (config: StoredConfig): string =>
	createHash("sha256").update(JSON.stringify(config)).digest("hex");

const createBackups = (dependencies: {
	isOwner: (userId: number) => Promise<boolean>;
	getConfig: () => StoredConfig;
	update: (mutate: (current: StoredConfig) => StoredConfig) => Promise<StoredConfig>;
	logger?: Pick<TMusicContext["logger"], "error">;
}) => {
	const pending = new Map<string, { userId: number; expires: number; currentHash: string; config: StoredConfig }>();
	const applying = new Set<string>();

	const requireOwner = async (userId: number): Promise<void> => {
		if (!await dependencies.isOwner(userId))
			throw userError("backup.ownerOnly");
	};

	return {
		async export(userId: number, includeSecrets: boolean, password?: string) {
			await requireOwner(userId);

			if (typeof includeSecrets !== "boolean")
				throw userError("backup.invalid");

			return exportSettings(dependencies.getConfig(), includeSecrets, password);
		},
		async preview(userId: number, data: string, password?: string) {
			await requireOwner(userId);

			let stage = "reading backup file";

			try {
				const backup = await readSettingsBackup(data, password);
				const current = dependencies.getConfig();

				stage = "preparing destination configuration";

				const config = prepareSettingsImport(backup, current);

				for (const [id, entry] of pending)
					if (entry.userId === userId || entry.expires <= Date.now())
						pending.delete(id);

				while (pending.size >= 10)
					pending.delete(pending.keys().next().value!);

				const id = randomUUID();

				pending.set(id, { userId, expires: Date.now() + 5 * 60_000, currentHash: fingerprint(current), config });

				return {
					id,
					createdAt: backup.createdAt,
					pluginVersion: backup.pluginVersion,
					includesSecrets: backup.includesSecrets,
					proxies: config.proxies.length,
					streamers: config.streamers.length
				};
			} catch (error) {
				dependencies.logger?.error(`Settings import preview failed while ${stage}: ${diagnosticDetail(error, [password ?? ""])}`);

				throw error;
			}
		},
		async apply(userId: number, id: string) {
			await requireOwner(userId);

			const entry = pending.get(id);

			if (!entry || entry.userId !== userId || entry.expires <= Date.now() || applying.has(id)) {
				if (entry?.expires && entry.expires <= Date.now())
					pending.delete(id);

				throw userError("backup.expired");
			}

			applying.add(id);

			try {
				await dependencies.update((current) => {
					if (fingerprint(current) !== entry.currentHash)
						throw userError("backup.changed");

					return structuredClone(entry.config);
				});
				pending.delete(id);
			} catch (error) {
				dependencies.logger?.error(`Settings import apply failed while validating or persisting configuration: ${diagnosticDetail(error, [...configSecrets(entry.config), ...configSecrets(dependencies.getConfig())])}`);

				throw error;
			} finally {
				applying.delete(id);
			}

			return { applied: true as const };
		}
	};
};

export { createBackups };
