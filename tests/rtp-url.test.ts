import { describe, expect, test } from "bun:test";
import { buildRtpUrl, opusRtpCodecParameters, reserveUdpPort } from "../src/server/ffmpeg";

describe("rtp url", () => {
  test("pins the ffmpeg source port", () => {
    expect(buildRtpUrl("127.0.0.1", 40000, 50000)).toBe(
      "rtp://127.0.0.1:40000?pkt_size=1200&localrtpport=50000",
    );
  });

  test("reserves a usable udp port", async () => {
    const port = await reserveUdpPort();

    expect(port).toBeGreaterThan(0);
    expect(port).toBeLessThan(65536);
  });
});

test("Opus RTP parameters declare stereo and the configured bitrate", () => {
  expect(opusRtpCodecParameters("96k")).toEqual({
    stereo: 1,
    "sprop-stereo": 1,
    maxplaybackrate: 48000,
    maxaveragebitrate: 96000,
  });
  expect(opusRtpCodecParameters(undefined).maxaveragebitrate).toBe(128000);
});
