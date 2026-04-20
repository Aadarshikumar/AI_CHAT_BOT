import { PrevUser } from "./context/UserContext.jsx";

const IMAGE_API_URL = "https://router.huggingface.co/fal-ai/fal-ai/fast-sdxl?_subdomain=queue";
const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 45;

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function getHuggingFaceApiKey() {
	return (
		import.meta.env.VITE_HUGGINGFACE_API_KEY ||
		import.meta.env.VITE_HUGGING_FACE_API_KEY ||
		import.meta.env.HUGGING_FACE_API_KEY ||
		import.meta.env.HUGGINGFACE_API_KEY ||
		""
	).trim();
}

function getMessageFromPayload(payload, fallbackMessage) {
	if (!payload || typeof payload !== "object") {
		return fallbackMessage;
	}

	const message =
		payload?.error?.message ||
		payload?.error ||
		payload?.message ||
		payload?.detail ||
		payload?.status_message;

	if (typeof message === "string" && message.trim()) {
		return message.trim();
	}

	return fallbackMessage;
}

function extractImageUrl(payload) {
	const candidates = [
		payload?.images?.[0]?.url,
		payload?.images?.[0]?.image_url,
		payload?.image?.url,
		payload?.output?.images?.[0]?.url,
		payload?.result?.images?.[0]?.url,
		payload?.data?.images?.[0]?.url,
		payload?.response?.images?.[0]?.url,
	];

	const found = candidates.find((value) => typeof value === "string" && value.trim());
	return found ? found.trim() : null;
}

function extractDataUrl(payload) {
	const base64Candidates = [
		payload?.images?.[0]?.base64,
		payload?.images?.[0]?.b64_json,
		payload?.image?.base64,
		payload?.output?.images?.[0]?.base64,
		payload?.result?.images?.[0]?.base64,
		payload?.data?.images?.[0]?.base64,
	];

	const base64 = base64Candidates.find((value) => typeof value === "string" && value.trim());
	if (!base64) {
		return null;
	}

	if (base64.startsWith("data:image/")) {
		return base64;
	}

	const mimeType =
		payload?.images?.[0]?.mime_type ||
		payload?.image?.mime_type ||
		payload?.mime_type ||
		"image/png";

	return `data:${mimeType};base64,${base64}`;
}

function isPendingPollResponse(statusCode, message) {
	if (statusCode === 202 || statusCode === 425 || statusCode === 429) {
		return true;
	}

	if (statusCode === 400 || statusCode === 404 || statusCode === 409) {
		const normalized = String(message || "").toLowerCase();
		return (
			normalized.includes("still in progress") ||
			normalized.includes("in progress") ||
			normalized.includes("not ready") ||
			normalized.includes("processing") ||
			normalized.includes("pending")
		);
	}

	return false;
}

async function pollQueuedResult(responseUrl, apiKey) {
	for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
		const pollResponse = await fetch(responseUrl, {
			headers: {
				Authorization: `Bearer ${apiKey}`,
			},
		});

		if (!pollResponse.ok) {
			let message = `Image generation polling failed with status ${pollResponse.status}.`;
			try {
				const errorData = await pollResponse.json();
				message = getMessageFromPayload(errorData, message);
			} catch {
				// Keep fallback message when response is not JSON.
			}

			if (isPendingPollResponse(pollResponse.status, message)) {
				console.log(`[HF] Queue pending: ${message} (${attempt}/${MAX_POLL_ATTEMPTS})`);
				if (attempt < MAX_POLL_ATTEMPTS) {
					await sleep(POLL_INTERVAL_MS);
					continue;
				}
			}

			throw new Error(message);
		}

		const contentType = (pollResponse.headers.get("content-type") || "").toLowerCase();
		if (contentType.startsWith("image/")) {
			console.log("[HF] Queue completed with image binary.");
			return pollResponse.blob();
		}

		const payload = await pollResponse.json();
		const imageUrl = extractImageUrl(payload);
		if (imageUrl) {
			console.log("[HF] Queue completed with image URL.");
			return imageUrl;
		}

		const dataUrl = extractDataUrl(payload);
		if (dataUrl) {
			console.log("[HF] Queue completed with base64 image.");
			return dataUrl;
		}

		const status = String(payload?.status || payload?.state || payload?.result?.status || "").toUpperCase();
		console.log(`[HF] Queue status: ${status || "UNKNOWN"} (${attempt}/${MAX_POLL_ATTEMPTS})`);

		if (["FAILED", "ERROR", "CANCELLED"].includes(status)) {
			throw new Error(getMessageFromPayload(payload, "Image generation failed on provider side."));
		}

		if (["COMPLETED", "SUCCEEDED", "DONE", "FINISHED"].includes(status)) {
			throw new Error("Image generation finished but no image payload was returned.");
		}

		if (attempt < MAX_POLL_ATTEMPTS) {
			await sleep(POLL_INTERVAL_MS);
		}
	}

	throw new Error("Image generation timed out. Please try again.");
}

export async function query() {
	const apiKey = getHuggingFaceApiKey();
	if (!apiKey) {
		throw new Error("Hugging Face API key is missing. Add VITE_HUGGINGFACE_API_KEY or HUGGING_FACE_API_KEY in your .env file and restart the app.");
	}

	const prompt = (PrevUser.prompt || "").trim();
	if (!prompt) {
		throw new Error("Please enter a prompt to generate an image.");
	}

	console.log("[HF] Starting image generation request...");

	const response = await fetch(
		IMAGE_API_URL,
		{
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
			},
			method: "POST",
			body: JSON.stringify({ prompt }),
		}
	);

	if (!response.ok) {
		let message = `Image generation failed with status ${response.status}.`;
		try {
			const data = await response.json();
			message = getMessageFromPayload(data, message);
		} catch {
			// Keep fallback message when response is not JSON.
		}
		throw new Error(message);
	}

	const contentType = (response.headers.get("content-type") || "").toLowerCase();
	if (contentType.startsWith("image/")) {
		console.log("[HF] Received direct image binary response.");
		return response.blob();
	}

	if (contentType.includes("application/json")) {
		const payload = await response.json();

		const imageUrl = extractImageUrl(payload);
		if (imageUrl) {
			console.log("[HF] Received direct image URL response.");
			return imageUrl;
		}

		const dataUrl = extractDataUrl(payload);
		if (dataUrl) {
			console.log("[HF] Received direct base64 image response.");
			return dataUrl;
		}

		const responseUrl = payload?.response_url || payload?.status_url || payload?.polling_url;
		if (responseUrl) {
			console.log("[HF] Request accepted in queue. Polling for final image...");
			return pollQueuedResult(responseUrl, apiKey);
		}

		throw new Error(getMessageFromPayload(payload, "Image provider returned JSON but no image result."));
	}

	console.log("[HF] Received unknown content type, attempting blob decode.");
	return response.blob();
}