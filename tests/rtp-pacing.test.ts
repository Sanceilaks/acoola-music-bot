import { expect, test } from "bun:test";
import { createSocket } from "node:dgram";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { killMusicStream, reserveUdpPort, signalMusicStream, spawnMusicStream } from "../src/server/ffmpeg";
import { getDataDir, setDataDir } from "../src/server/paths";

// Opt in to the local UDP integration check; ordinary tests need no FFmpeg.
const binary = process.env.FFMPEG_TEST_BIN;

for (const input of ["file", "pipe", "hls", "legacy"] as const)
	test.skipIf(!binary || (input === "legacy" && process.platform === "win32"))(`RTP stays paced for ${input} audio at startup and after pause`, async () => {
		const directory = await mkdtemp(join(tmpdir(), "akoola-rtp-pacing-"));
		const previousDataDir = getDataDir();
		const socket = createSocket("udp4");
		const packets: { at: number; sequence: number }[] = [];
		const errors: unknown[][] = [];
		const messages: unknown[][] = [];
		let running: Awaited<ReturnType<typeof spawnMusicStream>> | null = null;
		let bound = false;

		const waitForPackets = async (count: number): Promise<void> => {
			const deadline = performance.now() + 5000;

			while (packets.length < count) {
				if (performance.now() > deadline)
					throw new Error(`Timed out receiving RTP: ${packets.length}/${count}; ${JSON.stringify(errors)}`);

				await Bun.sleep(10);
			}
		};

		try {
			await mkdir(join(directory, "bin"));

			const executable = join(directory, "bin", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");

			if (input === "legacy") {
				await symlink(binary!, join(directory, "bin", "ffmpeg-real"));
				await Bun.write(executable, `#!/bin/sh
if [ "$2" = "-h" ]; then
  printf '%s\\n' '-readrate_initial_burst <seconds>'
  exit 0
fi
for argument in "$@"; do
  if [ "$argument" = "-readrate_catchup" ]; then exit 88; fi
done
exec "$(dirname "$0")/ffmpeg-real" "$@"
`);
				await chmod(executable, 0o755);
			} else
				await symlink(binary!, executable);

			setDataDir(directory);

			const audio = join(directory, input === "hls" ? "audio.m3u8" : "audio.wav");

			const generated = Bun.spawn([
				binary!, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
				"sine=frequency=440:sample_rate=48000", "-t", "5",
				...(input === "hls" ? ["-c:a", "aac", "-f", "hls", "-hls_time", "1", "-hls_playlist_type", "vod"] : []),
				audio
			], { stdout: "ignore", stderr: "pipe" });

			expect(await generated.exited).toBe(0);

			await new Promise<void>((resolve, reject) => {
				socket.once("error", reject);
				socket.bind(0, "127.0.0.1", resolve);
			});
			bound = true;

			socket.on("message", (data) => {
				if (data.length >= 12 && (data[1]! & 127) === 111)
					packets.push({ at: performance.now(), sequence: data.readUInt16BE(2) });
			});

			const address = socket.address();

			if (typeof address === "string")
				throw new Error("Expected a UDP socket address");

			const contents = await readFile(audio);

			running = await spawnMusicStream({
				sourceUrl: audio,
				audioPayloadType: 111,
				audioSsrc: 12345678,
				rtpHost: "127.0.0.1",
				audioRtpPort: address.port,
				localRtpPort: await reserveUdpPort(),
				streamInput: input === "hls" ? { kind: "hls", headers: {}, proxy: { kind: "direct" } } : null,
				body: input === "pipe"
					? {
						stream: new ReadableStream<Uint8Array>({
							start(controller) {
								controller.enqueue(contents);
								controller.close();
							}
						}),
						cancel() {}
					}
					: null,
				log: (...values) =>
					messages.push(values),
				debug() {},
				error: (...messages) =>
					errors.push(messages)
			});

			await waitForPackets(20);
			// The previous zero burst setting emitted half a second almost at once.
			expect(packets[19]!.at - packets[0]!.at).toBeGreaterThan(250);

			signalMusicStream(running, "SIGSTOP");
			await Bun.sleep(1000);

			const resumeIndex = packets.length;

			signalMusicStream(running, "SIGCONT");
			await waitForPackets(resumeIndex + 30);
			expect(packets[resumeIndex + 29]!.at - packets[resumeIndex]!.at).toBeGreaterThan(400);

			for (let index = 1; index < packets.length; index++)
				expect(packets[index]!.sequence).toBe((packets[index - 1]!.sequence + 1) & 65535);

			if (input === "legacy")
				expect(JSON.stringify(messages)).toContain("does not support readrate_catchup");
		} finally {
			killMusicStream(running);

			if (running)
				await running.ffmpeg.exited;

			if (bound)
				socket.close();

			setDataDir(previousDataDir);
			await rm(directory, { recursive: true, force: true });
		}
	}, 15000);
