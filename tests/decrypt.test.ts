import { describe, expect, test } from "bun:test";
import { createTrackDecipher, decryptTrack, getFileInfoSign } from "../src/server/decrypt";

// Ciphertext from cryptography Cipher(AES, modes.CTR(bytes(16))) for this key and plaintext.
const KEY = "000102030405060708090a0b0c0d0e0f";
const PLAIN = Buffer.from("fLaC fake audio payload".repeat(10));

const CIPHERTEXT = Buffer.from(
	"a0ed5a74a7e93ae90a6fe017c5a1b75903276af9faa1d078051afec30395466f69b7f237f0f486fc82f0160701e5d6d1d8ee0b485501a71831285237f3978c37490fd9be6e4a97d1c63237b3ad0cf1deeee6f0e64402e0382c3142b9f951b158f4389d390d89ce9fa5bb46c7d1236f0ed6534b7f8a4a7bc9d8b940b6c61a667dcc4be71d9836b1f796b23341b1fa6af50029017a7e46473718cc7f9a93587969082fc255c0bc254d9b997e5ddaf09d42926bf7b98bfa63fe0a67f7b0b13af0bb028584c87c0de03001578533aad5926087fdd82fd9ff6c6bb897760ae412e2bf536cc0bf8328",
	"hex"
);

describe("decrypt", () => {
	test("matches the python library AES-CTR decrypt", () => {
		expect(Buffer.compare(decryptTrack(CIPHERTEXT, KEY), PLAIN)).toBe(0);
	});

	test("decrypts a stream in pieces the same way", () => {
		const decipher = createTrackDecipher(KEY);
		const head = decipher.update(CIPHERTEXT.subarray(0, 17));
		const tail = decipher.update(CIPHERTEXT.subarray(17));
		const end = decipher.final();

		expect(Buffer.compare(Buffer.concat([head, tail, end]), PLAIN)).toBe(0);
	});

	test("signs get-file-info the same way as yandex_music.utils.sign_request", () => {
		const sign = getFileInfoSign("4784420:100500", "lossless", ["flac", "aac", "mp3"], "encraw", {
			key: "SUPER_SECRET_KEY",
			timestamp: 1668687184
		});

		expect(sign.timestamp).toBe(1668687184);
		expect(sign.value).toBe("YH39qNGT90cOfpuP1sJgexVzcthU6SPLf9nSkbJnecQ");
		expect(sign.value.endsWith("=")).toBe(false);
	});
});
