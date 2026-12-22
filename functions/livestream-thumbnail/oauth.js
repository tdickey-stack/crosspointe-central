// Read on demand so a missing grant never blocks unrelated deployments.
async function credentials() {
  const {GoogleAuth} = await import("google-auth-library");
  const auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const project = await auth.getProjectId();
  const client = await auth.getClient();
  const result = await client.request({
    url: "https://secretmanager.googleapis.com/v1/projects/" + project +
      "/secrets/CENTRAL_YOUTUBE_THUMBNAIL_OAUTH/versions/latest:access",
    timeout: 5000, retry: false,
  });
  const bytes = Buffer.from(result.data.payload.data, "base64");
  return JSON.parse(bytes.toString("utf8"));
}

export async function thumbnailToken(channelId, read = credentials,
    send = fetch) {
  const {client_id: id, client_secret: secret, refresh_token: refresh} =
    await read();
  if (!id || !secret || !refresh) throw new Error("Missing OAuth credentials");
  const response = await send("https://oauth2.googleapis.com/token", {
    method: "POST", signal: AbortSignal.timeout(8000), redirect: "error",
    body: new URLSearchParams({
      client_id: id, client_secret: secret, refresh_token: refresh,
      grant_type: "refresh_token",
    }),
  });
  if (!response.ok) throw new Error("Unable to refresh YouTube token");
  const token = await response.json();
  const scopes = new Set((token.scope || "").split(" "));
  if (!token.access_token ||
      !scopes.has("https://www.googleapis.com/auth/youtube.readonly") ||
      !scopes.has("https://www.googleapis.com/auth/youtube.upload")) {
    throw new Error("Missing YouTube scopes");
  }
  if (channelId) {
    const channels = await send(
        "https://youtube.googleapis.com/youtube/v3/channels?part=id&mine=true",
        {headers: {Authorization: "Bearer " + token.access_token},
          signal: AbortSignal.timeout(8000), redirect: "error"},
    );
    if (!channels.ok || !(await channels.json()).items?.some(
        (channel) => channel.id === channelId,
    )) throw new Error("Wrong YouTube channel");
  }
  return token.access_token;
}
