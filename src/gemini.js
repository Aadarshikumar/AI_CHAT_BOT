import { PrevUser } from "./context/UserContext.jsx";

const API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

function getApiKey() {
    return (import.meta.env.VITE_GEMINI_API_KEY || import.meta.env.GEMINI_API_KEY || "").trim();
}

function getModels() {
    const configuredModel = (import.meta.env.VITE_GEMINI_MODEL || "").trim();
    const fallbacks = ["gemini-2.0-flash", "gemini-1.5-flash"];
    return [...new Set([configuredModel, ...fallbacks].filter(Boolean))];
}
// Aadarsh console testing

function extractText(data) {
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts
        .map((part) => part?.text)
        .filter(Boolean)
        .join("\n")
        .trim();

    if (!text) return null;
    return text.replace(/\*\*(.*?)\*\*/g, "$1");
}

function formatApiError(status, message) {
    if (status === 401 || status === 403) {
        return "API key is invalid or blocked. Please check VITE_GEMINI_API_KEY.";
    }

    if (status === 429) {
        return "Gemini quota is exceeded right now. Please wait and retry, or use a key/project with available quota.";
    }

    return `API error: ${message}`;
}

export async function generateResponse() {
    const apiKey = getApiKey();
    if (!apiKey) {
        return "API key is missing. Add VITE_GEMINI_API_KEY in your .env file and restart the app.";
    }

    const prompt = (PrevUser.prompt || "").trim();
    const hasImage = Boolean(PrevUser && PrevUser.mime_type && PrevUser.data);
    if (!prompt && !hasImage) {
        return "Please enter a message or upload an image first.";
    }

    // Build parts array conditionally
    const parts = [];

    if (prompt) {
        parts.push({
            "text": prompt
        });
    }

    // Only add inline_data if mime_type and data exist
    if (hasImage) {
        parts.push({
            "inline_data": {
                "mime_type": PrevUser.mime_type,
                "data": PrevUser.data
            }
        });
    }

    const requestOption = {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'},
        body: JSON.stringify({
            "contents": [
                {
                    "parts": parts
                }
            ]
        })
    };


    let lastError = "Sorry, I am unable to process your request at the moment.";

    for (const model of getModels()) {
        const apiUrl = `${API_BASE_URL}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

        try {
            const response = await fetch(apiUrl, requestOption);
            const data = await response.json();

            if (!response.ok) {
                const apiMessage = data?.error?.message || `Request failed with status ${response.status}.`;
                const isModelIssue = response.status === 404 || /model|not found|unsupported/i.test(apiMessage);
                lastError = formatApiError(response.status, apiMessage);

                if (isModelIssue) {
                    continue;
                }

                return lastError;
            }

            const apiResponse = extractText(data);
            if (apiResponse) {
                return apiResponse;
            }

            lastError = "Sorry, I received an empty response from the API.";
        } catch (error) {
            console.error("Error fetching API:", error);
            lastError = "Network error: unable to reach the API right now.";
        }
    }

    return lastError;
}
