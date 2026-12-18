import type { AccessToken, IAuthStrategy, SdkConfiguration } from "@spotify/web-api-ts-sdk";
import { metadataSignal, type ProxyFetch } from "../net/fetch";

const TOKEN_URL = "https://accounts.spotify.com/api/token";

// ClientCredentialsStrategy calls the global fetch for tokens and ignores the
// fetch passed to SpotifyApi. This strategy uses the same transport for the
// token request and leaves API calls on that transport via SpotifyApi options.
// A saved user refresh token uses the refresh grant. Otherwise the request is
// client credentials. A rotated refresh token stays in this instance.
class ProxiedClientCredentials implements IAuthStrategy {
	private configuration: SdkConfiguration | null = null;
	private cached: AccessToken | null = null;
	private pending: Promise<AccessToken> | null = null;

	private refreshToken: string;

	constructor(
		private readonly clientId: string,
		private readonly clientSecret: string,
		private readonly request: ProxyFetch,
		refreshToken = ""
	) {
		this.refreshToken = refreshToken.trim();
	}

	setConfiguration(configuration: SdkConfiguration): void {
		this.configuration = configuration;
	}

	async getAccessToken(): Promise<AccessToken | null> {
		if (!this.cached || (this.cached.expires ?? 0) <= Date.now())
			return null;

		return this.cached;
	}

	removeAccessToken(): void {
		this.cached = null;
	}

	getOrCreateAccessToken(): Promise<AccessToken> {
		const current = this.cached;

		if (current && (current.expires ?? 0) > Date.now())
			return Promise.resolve(current);

		if (!this.pending) {
			// A token refresh is shared by concurrent requests and must outlive any one search.
			const request = metadataSignal.run(undefined, () =>
				this.requestToken()).finally(() => {
				this.pending = null;
			});

			this.pending = request;
		}

		return this.pending;
	}

	private transport(): ProxyFetch {
		return this.configuration?.fetch ?? this.request;
	}

	private async requestToken(): Promise<AccessToken> {
		const credentials = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64");
		const refresh = this.refreshToken;

		const response = await this.transport()(TOKEN_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/x-www-form-urlencoded",
				"Authorization": `Basic ${credentials}`
			},
			body: refresh
				? `grant_type=refresh_token&refresh_token=${encodeURIComponent(refresh)}`
				: "grant_type=client_credentials"
		});

		if (!response.ok)
			throw new Error("Failed to get access token.");

		const json = (await response.json()) as Partial<AccessToken>;
		const expiresIn = Number(json.expires_in);

		const token: AccessToken = {
			access_token: typeof json.access_token === "string" ? json.access_token : "",
			token_type: typeof json.token_type === "string" ? json.token_type : "Bearer",
			expires_in: Number.isFinite(expiresIn) ? expiresIn : 0,
			refresh_token: typeof json.refresh_token === "string" ? json.refresh_token : "",
			expires: Date.now() + (Number.isFinite(expiresIn) ? expiresIn * 1000 : 0)
		};

		if (!token.access_token)
			throw new Error("Failed to get access token.");

		if (token.refresh_token)
			this.refreshToken = token.refresh_token;

		this.cached = token;

		return token;
	}
}

export { ProxiedClientCredentials };
