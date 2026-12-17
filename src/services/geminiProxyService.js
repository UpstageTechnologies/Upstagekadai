const DEFAULT_GEMINI_PROXY_URL =
  "https://us-central1-scaner-billing.cloudfunctions.net/geminiGenerateContent";

/**
 * Returns the backend Cloud Function proxy URL for Gemini Vision AI requests.
 * Never embeds or requests a Google Cloud API key in the React Native client.
 */
export function getGeminiProxyUrl() {
  const configured =
    typeof process !== "undefined" &&
    process?.env?.GEMINI_PROXY_URL &&
    String(process.env.GEMINI_PROXY_URL).trim();
  return configured || DEFAULT_GEMINI_PROXY_URL;
}

/**
 * Invokes the backend `geminiGenerateContent` Firebase Cloud Function.
 *
 * @param {Object} params
 * @param {string} [params.model="gemini-3.8-flash"]
 * @param {Array} params.contents
 * @param {Object} [params.generationConfig]
 * @param {string} [params.serviceName="geminiProxyService"]
 * @param {string} [params.errorPrefix="AI Scan"]
 * @returns {Promise<{ candidates?: Array }>}
 */
export async function generateGeminiContent({
  model = "gemini-3.8-flash",
  contents,
  generationConfig,
  serviceName = "geminiProxyService",
  errorPrefix = "AI Scan",
}) {
  const endpoint = getGeminiProxyUrl();
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      data: {
        model,
        contents,
        generationConfig,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    console.warn(`[${serviceName}] Gemini API error response:`, errText);
    throw new Error(`${errorPrefix} failed with status ${response.status}`);
  }

  const json = await response.json();
  if (json?.error) {
    const msg = json.error?.message || json.error?.status || `${errorPrefix} failed`;
    throw new Error(msg);
  }

  return json?.result || json;
}
