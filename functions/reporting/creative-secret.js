import {GoogleAuth} from "google-auth-library";

export async function loadSecret(name) {
  const auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  try {
    const project = encodeURIComponent(await auth.getProjectId());
    const response = await auth.request({
      url: "https://secretmanager.googleapis.com/v1/projects/" + project +
        "/secrets/" + name + "/versions/latest:access",
      timeout: 15000,
    });
    const data = response.data?.payload?.data;
    if (!data) throw Error("Empty credential");
    return Buffer.from(data, "base64").toString("utf8").trim();
  } catch {
    throw new Error("Could not read " + name + " from Secret Manager.");
  }
}
